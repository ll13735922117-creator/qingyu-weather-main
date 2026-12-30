"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { mapForecast } = require("../lib/map");
const { wmoCode } = require("../lib/codes");
const { zonedParts } = require("../lib/time");
const { buildFixtures } = require("./fixtures");

function validateUiShape(payload, timezone, now = Date.now()) {
  const { current, hourly, daily, utc_offset_seconds: offset } = payload;
  assert.equal(Number.isSafeInteger(offset), true);
  assert.equal(Array.isArray(daily.time) && daily.time.length >= 7, true);
  assert.equal(Array.isArray(hourly.time), true);
  assert.equal(Number.isFinite(current.time), true);
  assert.equal(now - current.time * 1000 <= 36e5, true);
  assert.equal(current.time * 1000 - now <= 5 * 6e4, true);
  const today = zonedParts(timezone, now).date;
  const dates = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(today + "T00:00Z") + i * 864e5).toISOString().slice(0, 10));
  const dailyDates = daily.time.map((k) => new Date((k + offset) * 1000).toISOString().slice(0, 10));
  for (const date of dates) assert.equal(dailyDates.includes(date), true, date);
  let prev = null;
  const hoursByDate = Object.fromEntries(dates.map((d) => [d, 0]));
  for (let i = 0; i < hourly.time.length; i++) {
    const t = hourly.time[i];
    if (prev != null) assert.equal(t, prev + 3600);
    prev = t;
    const local = zonedParts(timezone, t * 1000);
    if (hoursByDate[local.date] != null) {
      if (hoursByDate[local.date] === 0) {
        assert.equal(local.stamp.endsWith("T00:00") || local.stamp.endsWith("T01:00"), true);
      }
      hoursByDate[local.date] += 1;
    }
    assert.equal(Number.isFinite(hourly.temperature_2m[i]), true);
    assert.equal(Number.isFinite(hourly.weather_code[i]), true);
  }
  for (const date of dates) {
    assert.equal(hoursByDate[date] >= 23 && hoursByDate[date] <= 25, true, `${date} hours ${hoursByDate[date]}`);
  }
}

describe("QWeather mapping", () => {
  it("maps condition codes onto the UI weather codes", () => {
    assert.equal(wmoCode("100"), 0);
    assert.equal(wmoCode("104"), 3);
    assert.equal(wmoCode("305"), 61);
    assert.equal(wmoCode("302"), 95);
    assert.equal(wmoCode("400"), 71);
  });

  it("produces a payload the existing forecast parser can read", () => {
    const now = Date.now();
    const fixtures = buildFixtures(now);
    const payload = mapForecast({ ...fixtures, timezone: "Asia/Shanghai", now });
    validateUiShape(payload, "Asia/Shanghai", now);
    assert.equal(payload.current.temperature_2m, 9.2);
    assert.equal(payload.current.relative_humidity_2m, 48);
    assert.equal(payload.current.wind_speed_10m, 9);
    assert.equal(payload.daily.temperature_2m_max[0], 12);
    assert.equal(payload.attributions.includes("和风天气"), true);
    assert.equal(payload.attributions.includes("https://developer.qweather.com/attribution.html"), true);
  });
});
