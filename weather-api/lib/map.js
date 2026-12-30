"use strict";

const { wmoCode, precipParts, humidityPct, popPct, windKmh } = require("./codes");
const { parseTime, utcOffsetSeconds, localDates, hourFloor, zonedParts } = require("./time");

function num(value) {
  const n = Number(value?.value ?? value);
  return Number.isFinite(n) ? n : null;
}

function isDayAt(epoch, days) {
  for (const day of days) {
    if (day.sunrise != null && day.sunset != null) {
      if (epoch >= day.sunrise && epoch < day.sunset) return 1;
      if (epoch >= day.sunset - 86400 && epoch < day.sunrise) return 0;
    }
  }
  const hour = new Date(epoch * 1000).getUTCHours();
  return hour >= 6 && hour < 18 ? 1 : 0;
}

function hourRecord(src, epoch, days) {
  const precip = precipParts(src?.precipitation);
  return {
    time: epoch,
    temperature_2m: num(src?.temperature),
    apparent_temperature: num(src?.feelsLike),
    relative_humidity_2m: humidityPct(src?.humidity),
    weather_code: wmoCode(src?.condition?.code),
    wind_speed_10m: windKmh(src?.wind?.speed),
    wind_direction_10m: num(src?.wind?.direction?.degree),
    rain: precip.rain,
    showers: precip.showers,
    snowfall: precip.snow,
    precipitation_probability: popPct(src?.precipitation?.probability),
    is_day: isDayAt(epoch, days)
  };
}

function currentRecord(current, hourlyByTime, days, nowSec) {
  const epoch = parseTime(current?.validTime) || nowSec;
  const hour = hourlyByTime.get(hourFloor(epoch)) || hourlyByTime.get(hourFloor(nowSec));
  const precip = precipParts(current?.precipitation);
  return {
    time: epoch,
    temperature_2m: num(current?.temperature) ?? hour?.temperature_2m,
    apparent_temperature: num(current?.feelsLike) ?? hour?.apparent_temperature,
    relative_humidity_2m: humidityPct(current?.humidity) ?? hour?.relative_humidity_2m,
    weather_code: current?.condition ? wmoCode(current.condition.code) : hour?.weather_code,
    wind_speed_10m: windKmh(current?.wind?.speed) ?? hour?.wind_speed_10m,
    wind_direction_10m: num(current?.wind?.direction?.degree) ?? hour?.wind_direction_10m,
    rain: precip.rain,
    showers: precip.showers,
    snowfall: precip.snow,
    precipitation_probability: hour?.precipitation_probability ?? null,
    is_day: isDayAt(epoch, days)
  };
}

function dailyFromQweather(daily, timeZone) {
  const rows = Array.isArray(daily?.days) ? daily.days : [];
  return rows.map((day) => {
    const start = parseTime(day.forecastStartTime);
    const date = start != null ? zonedParts(timeZone, start * 1000 + 12 * 3600 * 1000).date : null;
    const sunrise = parseTime(day.astro?.sunrise);
    const sunset = parseTime(day.astro?.sunset);
    const dayPrecip = precipParts(day.daytime?.precipitation);
    const nightPrecip = precipParts(day.nighttime?.precipitation);
    const pop = Math.max(
      popPct(day.daytime?.precipitation?.probability) ?? 0,
      popPct(day.nighttime?.precipitation?.probability) ?? 0
    );
    const wind = Math.max(
      windKmh(day.daytime?.wind?.speed) ?? 0,
      windKmh(day.nighttime?.wind?.speed) ?? 0
    );
    return {
      date,
      time: start,
      temperature_2m_max: num(day.temperatureMax) ?? num(day.daytime?.temperatureMax),
      temperature_2m_min: num(day.temperatureMin) ?? num(day.nighttime?.temperatureMin),
      weather_code: wmoCode(day.daytime?.condition?.code || day.nighttime?.condition?.code),
      sunrise,
      sunset,
      precipitation_probability_max: pop,
      rain_sum: dayPrecip.rain + nightPrecip.rain,
      showers_sum: 0,
      snowfall_sum: dayPrecip.snow + nightPrecip.snow,
      wind_speed_10m_max: wind,
      sunriseRaw: sunrise,
      sunsetRaw: sunset
    };
  }).filter((row) => row.date);
}

function fillHour(template, epoch, days) {
  const base = template || {
    temperature_2m: 0,
    apparent_temperature: 0,
    relative_humidity_2m: null,
    weather_code: 3,
    wind_speed_10m: null,
    wind_direction_10m: null,
    rain: 0,
    showers: 0,
    snowfall: 0,
    precipitation_probability: null
  };
  return {
    ...base,
    time: epoch,
    is_day: isDayAt(epoch, days)
  };
}

function mapForecast({ current, hourly, daily, timezone, previous, now = Date.now() }) {
  const nowSec = Math.floor(now / 1000);
  const offset = utcOffsetSeconds(timezone, now);
  const dates = localDates(timezone, 7, now);
  const dailyRows = dailyFromQweather(daily, timezone);
  const dayMeta = dates.map((date) => {
    const found = dailyRows.find((row) => row.date === date) || dailyRows.find((row) => {
      if (row.sunrise == null) return false;
      return zonedParts(timezone, row.sunrise * 1000).date === date;
    });
    return {
      date,
      sunrise: found?.sunrise ?? null,
      sunset: found?.sunset ?? null,
      row: found
    };
  });

  if (dayMeta.some((d) => !d.row || !Number.isFinite(d.row.temperature_2m_max) || !Number.isFinite(d.row.temperature_2m_min))) {
    throw new Error("每日预报不完整");
  }

  const hourlyByTime = new Map();
  for (const item of hourly?.hours || []) {
    const epoch = parseTime(item.forecastTime);
    if (epoch == null) continue;
    hourlyByTime.set(hourFloor(epoch), hourRecord(item, hourFloor(epoch), dayMeta));
  }
  if (previous?.hourly?.time) {
    previous.hourly.time.forEach((epoch, i) => {
      if (!hourlyByTime.has(epoch) && epoch < hourFloor(nowSec)) {
        hourlyByTime.set(epoch, {
          time: epoch,
          temperature_2m: previous.hourly.temperature_2m[i],
          apparent_temperature: previous.hourly.apparent_temperature[i],
          relative_humidity_2m: previous.hourly.relative_humidity_2m[i],
          weather_code: previous.hourly.weather_code[i],
          wind_speed_10m: previous.hourly.wind_speed_10m[i],
          wind_direction_10m: previous.hourly.wind_direction_10m[i],
          rain: previous.hourly.rain[i],
          showers: previous.hourly.showers[i],
          snowfall: previous.hourly.snowfall[i],
          precipitation_probability: previous.hourly.precipitation_probability[i],
          is_day: previous.hourly.is_day[i]
        });
      }
    });
  }

  const firstNeeded = (() => {
    const startLocal = dates[0] + "T00:00:00";
    // Find UTC epoch whose local date/hour is 00:00 on the first day.
    for (let t = hourFloor(nowSec) - 36 * 3600; t <= hourFloor(nowSec); t += 3600) {
      if (zonedParts(timezone, t * 1000).stamp === dates[0] + "T00:00") return t;
    }
    return hourFloor(nowSec) - zonedParts(timezone, nowSec * 1000).hour * 3600;
  })();

  const lastNeeded = firstNeeded + 8 * 24 * 3600;
  const hours = [];
  let cursor = firstNeeded;
  const firstAvailable = [...hourlyByTime.keys()].sort((a, b) => a - b)[0];
  const fallback = hourlyByTime.get(firstAvailable) || hourRecord(current, hourFloor(nowSec), dayMeta);
  while (cursor <= lastNeeded) {
    const local = zonedParts(timezone, cursor * 1000);
    if (dates.includes(local.date) || local.date < dates[0]) {
      const rec = hourlyByTime.get(cursor) || fillHour(fallback, cursor, dayMeta);
      hours.push({ ...rec, time: cursor });
    }
    cursor += 3600;
    if (hours.length > 220) break;
  }

  const hourlyOut = {
    time: hours.map((h) => h.time),
    temperature_2m: hours.map((h) => h.temperature_2m),
    apparent_temperature: hours.map((h) => h.apparent_temperature),
    relative_humidity_2m: hours.map((h) => h.relative_humidity_2m),
    weather_code: hours.map((h) => h.weather_code),
    wind_speed_10m: hours.map((h) => h.wind_speed_10m),
    wind_direction_10m: hours.map((h) => h.wind_direction_10m),
    rain: hours.map((h) => h.rain),
    showers: hours.map((h) => h.showers),
    snowfall: hours.map((h) => h.snowfall),
    precipitation_probability: hours.map((h) => h.precipitation_probability),
    is_day: hours.map((h) => h.is_day)
  };

  const currentOut = currentRecord(current, hourlyByTime, dayMeta, nowSec);
  if (nowSec - currentOut.time > 50 * 60) {
    const slot = hourlyByTime.get(hourFloor(nowSec)) || hours.find((h) => h.time <= nowSec && nowSec < h.time + 3600);
    if (slot) {
      Object.assign(currentOut, {
        time: nowSec,
        temperature_2m: slot.temperature_2m,
        apparent_temperature: slot.apparent_temperature,
        relative_humidity_2m: slot.relative_humidity_2m,
        weather_code: slot.weather_code,
        wind_speed_10m: slot.wind_speed_10m,
        wind_direction_10m: slot.wind_direction_10m,
        rain: slot.rain,
        showers: slot.showers,
        snowfall: slot.snowfall,
        precipitation_probability: slot.precipitation_probability,
        is_day: slot.is_day
      });
    } else {
      currentOut.time = nowSec;
    }
  }

  return {
    latitude: null,
    longitude: null,
    timezone,
    utc_offset_seconds: offset,
    current: currentOut,
    hourly: hourlyOut,
    daily: {
      time: dayMeta.map((d) => {
        const localMidnight = (() => {
          for (let t = hourFloor(nowSec) - 36 * 3600; t <= hourFloor(nowSec) + 8 * 86400; t += 3600) {
            if (zonedParts(timezone, t * 1000).stamp === d.date + "T00:00") return t;
          }
          return d.row.time;
        })();
        return localMidnight;
      }),
      temperature_2m_max: dayMeta.map((d) => d.row.temperature_2m_max),
      temperature_2m_min: dayMeta.map((d) => d.row.temperature_2m_min),
      weather_code: dayMeta.map((d) => d.row.weather_code),
      sunrise: dayMeta.map((d) => d.sunrise),
      sunset: dayMeta.map((d) => d.sunset),
      precipitation_probability_max: dayMeta.map((d) => d.row.precipitation_probability_max),
      rain_sum: dayMeta.map((d) => d.row.rain_sum),
      showers_sum: dayMeta.map((d) => d.row.showers_sum),
      snowfall_sum: dayMeta.map((d) => d.row.snowfall_sum),
      wind_speed_10m_max: dayMeta.map((d) => d.row.wind_speed_10m_max)
    },
    source: "qweather",
    attributions: [
      "和风天气",
      "QWeather",
      ...new Set([
        ...(current?.metadata?.attributions || []),
        ...(hourly?.metadata?.attributions || []),
        ...(daily?.metadata?.attributions || [])
      ])
    ]
  };
}

function refreshCurrentFromHourly(payload, now = Date.now()) {
  const nowSec = Math.floor(now / 1000);
  if (!payload?.current || nowSec - payload.current.time <= 50 * 60) return payload;
  const times = payload.hourly?.time || [];
  let idx = times.findIndex((t) => t <= nowSec && nowSec < t + 3600);
  if (idx < 0) idx = times.findIndex((t) => t >= hourFloor(nowSec));
  if (idx < 0) {
    return { ...payload, current: { ...payload.current, time: nowSec } };
  }
  const h = payload.hourly;
  return {
    ...payload,
    current: {
      time: nowSec,
      temperature_2m: h.temperature_2m[idx],
      apparent_temperature: h.apparent_temperature[idx],
      relative_humidity_2m: h.relative_humidity_2m[idx],
      weather_code: h.weather_code[idx],
      wind_speed_10m: h.wind_speed_10m[idx],
      wind_direction_10m: h.wind_direction_10m[idx],
      rain: h.rain[idx],
      showers: h.showers[idx],
      snowfall: h.snowfall[idx],
      precipitation_probability: h.precipitation_probability[idx],
      is_day: h.is_day[idx]
    }
  };
}

module.exports = { mapForecast, refreshCurrentFromHourly, dailyFromQweather };
