"use strict";

const { wmoCode, precipParts, humidityPct, popPct, windKmh } = require("./codes");
const { parseTime, utcOffsetSeconds, localDates, hourFloor, zonedParts } = require("./time");

const number = (value) => Number.isFinite(value) ? value : null;
const sum = (a, b) => a == null || b == null ? null : a + b;
const max = (a, b) => a == null || b == null ? a ?? b : Math.max(a, b);

function columns(records) {
  return Object.fromEntries(Object.keys(records[0]).map((key) => [key, records.map((row) => row[key])]));
}

function rowAt(table, i) {
  return Object.fromEntries(Object.entries(table).map(([key, column]) => [key, column[i]]));
}

function dailyFromQweather(daily, timeZone) {
  return (daily?.days || []).map((day) => {
    const time = parseTime(day.forecastStartTime);
    const daytime = day.daytime;
    const nighttime = day.nighttime;
    const p = precipParts(daytime?.precipitation);
    const q = precipParts(nighttime?.precipitation);
    return {
      date: time == null ? null : zonedParts(timeZone, time * 1000).date,
      time,
      temperature_2m_max: number(day.temperatureMax?.value) ?? number(daytime?.temperatureMax?.value),
      temperature_2m_min: number(day.temperatureMin?.value) ?? number(nighttime?.temperatureMin?.value),
      weather_code: wmoCode(daytime?.condition?.code ?? nighttime?.condition?.code),
      sunrise: parseTime(day.astro?.sunrise),
      sunset: parseTime(day.astro?.sunset),
      precipitation_probability_max: max(
        popPct(daytime?.precipitation?.probability), popPct(nighttime?.precipitation?.probability)
      ),
      rain_sum: sum(p.rain, q.rain),
      showers_sum: sum(p.showers, q.showers),
      snowfall_sum: sum(p.snow, q.snow),
      wind_speed_10m_max: max(windKmh(daytime?.wind?.speed), windKmh(nighttime?.wind?.speed))
    };
  }).filter((day) => day.date);
}

function hourRecord(src, time, day) {
  const precip = precipParts(src?.precipitation);
  const hasSun = day?.sunrise != null && day?.sunset != null && day.sunrise !== day.sunset;
  return {
    time,
    temperature_2m: number(src?.temperature?.value),
    apparent_temperature: number(src?.feelsLike?.value),
    relative_humidity_2m: humidityPct(src?.humidity),
    weather_code: wmoCode(src?.condition?.code),
    wind_speed_10m: windKmh(src?.wind?.speed),
    wind_direction_10m: number(src?.wind?.direction?.degree),
    rain: precip.rain,
    showers: precip.showers,
    snowfall: precip.snow,
    precipitation_probability: popPct(src?.precipitation?.probability),
    is_day: hasSun ? Number(time >= day.sunrise && time < day.sunset) : null
  };
}

function validHour(row) {
  return Number.isSafeInteger(row?.time) && Number.isFinite(row.temperature_2m) && Number.isFinite(row.weather_code);
}

function mapForecast({ current, hourly, daily, timezone, previous, now = Date.now() }) {
  const nowSec = Math.floor(now / 1000);
  const dates = localDates(timezone, 7, now);
  const byDate = new Map(dailyFromQweather(daily, timezone).map((day) => [day.date, day]));
  const days = dates.map((date) => byDate.get(date));
  if (days.some((d) => !d || !Number.isFinite(d.weather_code) || !Number.isFinite(d.temperature_2m_max) ||
      !Number.isFinite(d.temperature_2m_min) || d.temperature_2m_max < d.temperature_2m_min)) {
    throw new Error("每日预报不完整");
  }

  const time = parseTime(current?.validTime);
  const observation = hourRecord(current, time, days[0]);
  const byTime = new Map();
  for (const item of hourly?.hours || []) {
    const epoch = parseTime(item.forecastTime);
    if (epoch == null) continue;
    const day = byDate.get(zonedParts(timezone, epoch * 1000).date);
    if (day) byTime.set(epoch, hourRecord(item, epoch, day));
  }
  if (!byTime.size) throw new Error("缺少逐小时天气预报");

  // Preserve the supplier's actual instants, including non-integer UTC offsets.
  const phase = byTime.keys().next().value % 3600;
  const slot = hourFloor(nowSec - phase) + phase;
  const forecast = byTime.get(slot);
  const fresh = validHour(observation) && time <= nowSec + 300 && time >= nowSec - 3600 &&
    zonedParts(timezone, time * 1000).date === dates[0];

  // Some responses start with the next hour. Use the real observation for
  // the active slot only. The current reading keeps its original timestamp.
  if (!validHour(forecast) && fresh) byTime.set(slot, { ...observation, time: slot });
  if (!validHour(byTime.get(slot))) throw new Error("当前天气不完整");

  // Reuse a continuous run of today's earlier forecasts if available.
  // A first visit has no history. Never backfill missing hours from the future.
  if (previous?.timezone === timezone && previous.hourly?.time) {
    previous.hourly.time.forEach((epoch, i) => {
      if (epoch < slot && epoch >= days[0].time && !byTime.has(epoch)) {
        byTime.set(epoch, rowAt(previous.hourly, i));
      }
    });
  }
  let start = slot;
  while (start - 3600 >= days[0].time && validHour(byTime.get(start - 3600))) start -= 3600;
  const hours = [];
  // Iterate actual hours until the end of day seven, including 23/25-hour DST days.
  for (let t = start; zonedParts(timezone, t * 1000).date <= dates[6]; t += 3600) {
    const row = byTime.get(t);
    if (!validHour(row)) throw new Error("逐时预报存在缺口");
    hours.push(row);
  }

  const useForecast = !fresh || (nowSec - time > 3000 && time < slot && validHour(forecast));
  const currentOut = useForecast
    ? { ...forecast, estimated: true }
    : { ...observation, precipitation_probability: forecast?.precipitation_probability ?? null };
  return {
    latitude: null,
    longitude: null,
    timezone,
    utc_offset_seconds: utcOffsetSeconds(timezone, now),
    current: currentOut,
    hourly: columns(hours),
    daily: columns(days),
    source: "qweather",
    attributions: [...new Set([
      "和风天气", "QWeather",
      ...(current?.metadata?.attributions || []),
      ...(hourly?.metadata?.attributions || []),
      ...(daily?.metadata?.attributions || [])
    ])]
  };
}

function refreshCurrentFromHourly(payload, now = Date.now()) {
  const nowSec = Math.floor(now / 1000);
  if (!payload?.current) return payload;
  const age = nowSec - payload.current.time;
  if (age >= 0 && age < (payload.current.estimated ? 3600 : 3000)) return payload;
  const idx = payload.hourly?.time?.findIndex((t) => t <= nowSec && nowSec < t + 3600);
  if (idx == null || idx < 0) return payload;
  const slot = rowAt(payload.hourly, idx);
  if (!validHour(slot) || slot.time <= payload.current.time) return payload;
  return {
    ...payload,
    utc_offset_seconds: utcOffsetSeconds(payload.timezone, now),
    current: { ...slot, estimated: true }
  };
}

module.exports = { mapForecast, refreshCurrentFromHourly, dailyFromQweather };
