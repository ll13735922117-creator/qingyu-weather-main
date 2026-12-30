"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { mapForecast, refreshCurrentFromHourly } = require("../lib/map");
const { wmoCode } = require("../lib/codes");
const { zonedParts, localDates } = require("../lib/time");
const { buildFixtures } = require("./fixtures");

const noon = Date.parse("2026-12-30T04:15:00Z");
function sample(now = noon, timezone = "Asia/Shanghai") {
  return { ...buildFixtures(now, timezone), timezone, now };
}

function validateUiShape({ current, hourly, daily, utc_offset_seconds: offset }, timezone, now) {
  assert.ok(Number.isSafeInteger(offset));
  const dates = localDates(timezone, 7, now);
  const local = (t) => zonedParts(timezone, t * 1000);
  assert.deepEqual(daily.time.map((t) => local(t).date), dates);
  assert.ok(current.time * 1000 <= now && now - current.time * 1000 <= 3600000);
  assert.ok(hourly.time[0] * 1000 <= now);
  assert.ok(Object.values(hourly).every((col) => col.length === hourly.time.length));
  const counts = Object.fromEntries(dates.map((d) => [d, 0]));
  for (const [i, t] of hourly.time.entries()) {
    if (i > 0) assert.equal(t, hourly.time[i - 1] + 3600);
    assert.ok(Number.isFinite(hourly.temperature_2m[i]));
    assert.ok(Number.isFinite(hourly.weather_code[i]));
    const stamp = local(t);
    if (i && !counts[stamp.date]) assert.notEqual(local(t - 60).date, stamp.date);
    counts[stamp.date]++;
  }
  assert.ok(counts[dates[0]] >= 1 && counts[dates[0]] <= 25);
  for (const date of dates.slice(1)) assert.ok(counts[date] >= 23 && counts[date] <= 25);
  assert.equal(local(hourly.time.at(-1) + 3600).date, localDates(timezone, 8, now)[7]);
  return counts;
}

describe("Weather v1 mapping", () => {
  it("maps daytime, rain, thunderstorm, snow and sleet codes used by the UI", () => {
    for (const [code, expected] of [
      [100, 0], [104, 3], [305, 61], [307, 65], [313, 66], [302, 95], [303, 97],
      [400, 71], [401, 73], [402, 75], [404, 68], [406, 83], [407, 85], [499, 71]
    ]) assert.equal(wmoCode(String(code)), expected);
    assert.equal(wmoCode(null), null);
    assert.ok(wmoCode("999") < 51);
  });

  it("converts wind, humidity and probability and deduplicates all credits", () => {
    const input = sample();
    input.hourly.metadata.attributions.push("Hourly credit");
    input.daily.metadata.attributions.push("Daily credit");
    const result = mapForecast(input);
    validateUiShape(result, input.timezone, input.now);
    assert.equal(result.current.temperature_2m, 9.2);
    assert.equal(result.current.relative_humidity_2m, 48);
    assert.equal(result.current.wind_speed_10m, 9);
    assert.equal(result.current.precipitation_probability, 10);
    assert.equal(result.hourly.wind_speed_10m[0], 10.8);
    assert.equal(result.daily.temperature_2m_max[0], 12);
    assert.equal(result.daily.precipitation_probability_max[0], 20);
    assert.equal(result.daily.wind_speed_10m_max[0], 14.4);
    assert.deepEqual(result.attributions, [
      "和风天气", "QWeather", "https://developer.qweather.com/attribution.html", "Hourly credit", "Daily credit"
    ]);
  });

  it("preserves mm of water equivalent without counting mixed precipitation twice", () => {
    const input = sample();
    const precip = (type, value) => ({ type, amount: { value, unit: "mm" }, probability: 0.82 });
    input.current.condition.code = "307";
    input.current.precipitation = precip("rain", 4);
    input.hourly.hours[1].condition.code = "402";
    input.hourly.hours[1].precipitation = precip("snow", 2.4);
    input.daily.days[0].daytime.precipitation = precip("mixed", 1.7);
    input.daily.days[0].nighttime.precipitation = precip("snow", 1.3);
    const { current, hourly, daily } = mapForecast(input);
    assert.equal(current.weather_code, 65);
    assert.equal(current.rain, 4);
    assert.equal(hourly.weather_code[1], 75);
    assert.equal(hourly.snowfall[1], 2.4);
    assert.equal(hourly.precipitation_probability[1], 82);
    assert.equal(daily.rain_sum[0], 1.7);
    assert.equal(daily.snowfall_sum[0], 1.3);
  });

  it("keeps null optional values and does not invent missing forecast hours or days", () => {
    const input = sample();
    input.current.humidity = null;
    input.hourly.hours[1].precipitation = null;
    input.daily.days[1].daytime.precipitation = null;
    const result = mapForecast(input);
    assert.equal(result.current.relative_humidity_2m, null);
    assert.equal(result.hourly.precipitation_probability[1], null);
    assert.equal(result.daily.rain_sum[1], null);
    assert.equal(result.hourly.time[0] * 1000, noon - 15 * 60000);
    input.hourly.hours.splice(8, 1);
    assert.throws(() => mapForecast(input), /逐时/);
    const short = sample();
    short.hourly.hours.length = 24;
    assert.throws(() => mapForecast(short), /逐时/);
    const missing = sample();
    missing.daily.days[6].temperatureMax.value = null;
    assert.throws(() => mapForecast(missing), /每日/);
  });

  it("uses the real observation when the first forecast starts next hour", () => {
    const input = sample();
    input.hourly.hours.shift();
    const result = mapForecast(input);
    assert.equal(result.current.time, noon / 1000);
    assert.equal(result.hourly.temperature_2m[0], 9.2);
    assert.equal(result.hourly.temperature_2m[1], 9);
    assert.equal(result.hourly.time[1], Date.parse(input.hourly.hours[0].forecastTime) / 1000);
    input.current.validTime = "2026-12-30T03:59Z";
    assert.equal(mapForecast(input).current.time, Date.parse(input.current.validTime) / 1000);
    input.current.validTime = "2026-12-30T00:00Z";
    assert.throws(() => mapForecast(input), /当前/);
  });

  it("only reuses today's existing earlier hours, and rolls the seven days at local midnight", () => {
    const previous = mapForecast(sample());
    const later = mapForecast({ ...sample(noon + 3 * 3600000), previous });
    assert.equal(later.hourly.time[0], previous.hourly.time[0]);
    assert.equal(later.hourly.temperature_2m[3], 8);
    const midnight = Date.parse("2026-12-30T16:00Z");
    const next = mapForecast({ ...sample(midnight), previous: later });
    assert.equal(next.daily.time[0], midnight / 1000);
    assert.equal(next.hourly.time[0], midnight / 1000);
    assert.equal(next.hourly.time.length, 168);
    assert.equal(next.current.is_day, 0);
    assert.equal(next.hourly.is_day[7], 1);
    assert.equal(next.hourly.is_day[17], 0);
  });

  it("labels hourly fallback and never stamps a stale observation with a new time", () => {
    const input = sample();
    const original = mapForecast(input);
    const refreshed = refreshCurrentFromHourly(original, noon + 105 * 60000);
    assert.equal(refreshed.current.estimated, true);
    assert.equal(refreshed.current.time, original.hourly.time[2]);
    assert.equal(refreshed.current.temperature_2m, original.hourly.temperature_2m[2]);
    assert.equal(original.current.time, noon / 1000);
    assert.equal(refreshCurrentFromHourly(original, noon + 8 * 86400000), original);
    input.current.validTime = "2026-12-30T02:30Z";
    const stale = mapForecast(input);
    assert.equal(stale.current.estimated, true);
    assert.equal(stale.current.time, original.hourly.time[0]);
  });

  for (const [zone, now, date, expected] of [
    ["America/New_York", "2026-03-07T17:15Z", "2026-03-08", 23],
    ["America/New_York", "2026-10-31T17:15Z", "2026-11-01", 25],
    ["Atlantic/Azores", "2026-03-27T22:03Z", "2026-03-29", 23],
    ["Asia/Kathmandu", "2026-12-30T18:20Z", "2026-12-31", 24]
  ]) {
    it(`respects ${expected} actual hours in ${zone} on ${date}`, () => {
      const input = sample(Date.parse(now), zone);
      const result = mapForecast(input);
      const counts = validateUiShape(result, zone, input.now);
      assert.equal(counts[date], expected);
      assert.equal(result.hourly.time[0], Date.parse(input.hourly.hours[0].forecastTime) / 1000);
    });
  }
});
