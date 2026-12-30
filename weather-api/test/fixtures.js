"use strict";

const { localDates, utcOffsetSeconds } = require("../lib/time");

function hourItem(iso, temp, code = "100") {
  return {
    forecastTime: iso,
    condition: { text: "晴", code },
    temperature: { value: temp, unit: "°C" },
    feelsLike: { value: temp + 1, unit: "°C" },
    humidity: 0.55,
    wind: { direction: { degree: 90, compass: "e" }, speed: { value: 3, unit: "m/s" }, scale: 2 },
    precipitation: { amount: { value: 0, unit: "mm" }, probability: 0.1, type: "none" }
  };
}

function localTimeUtc(timeZone, date, hour) {
  const local = Date.parse(date + "T00:00:00Z") + hour * 3600e3;
  // Prefer the first occurrence of a repeated midnight. For a skipped
  // midnight, use the first available hour of the same date.
  const before = utcOffsetSeconds(timeZone, local - 24 * 3600e3);
  const after = utcOffsetSeconds(timeZone, local + 24 * 3600e3);
  const candidates = [local - before * 1000, local - after * 1000].sort((a, b) => a - b);
  return candidates.find((t) => t + utcOffsetSeconds(timeZone, t) * 1000 >= local);
}

function buildFixtures(now = Date.now(), timeZone = "Asia/Shanghai") {
  const offset = utcOffsetSeconds(timeZone, now);
  const start = Math.floor((now / 1000 + offset) / 3600) * 3600 - offset;
  const hours = [];
  for (let i = 0; i < 192; i++) {
    hours.push(hourItem(new Date((start + i * 3600) * 1000).toISOString().replace(".000Z", "Z"), 8 + (i % 7)));
  }
  const dates = localDates(timeZone, 9, now);
  const days = dates.slice(0, 8).map((date, i) => {
    const midnight = localTimeUtc(timeZone, date, 0);
    const sunrise = new Date(localTimeUtc(timeZone, date, 7));
    const sunset = new Date(localTimeUtc(timeZone, date, 17));
    return {
      forecastStartTime: new Date(midnight).toISOString().replace(".000Z", "Z"),
      forecastEndTime: new Date(localTimeUtc(timeZone, dates[i + 1], 0)).toISOString().replace(".000Z", "Z"),
      astro: {
        sunrise: sunrise.toISOString().replace(".000Z", "Z"),
        sunset: sunset.toISOString().replace(".000Z", "Z")
      },
      temperatureMax: { value: 12 + i, unit: "°C" },
      temperatureMin: { value: 2 + i, unit: "°C" },
      daytime: {
        condition: { text: "晴", code: "100" },
        precipitation: { amount: { value: 0, unit: "mm" }, probability: 0.2, type: "none" },
        wind: { speed: { value: 4, unit: "m/s" } }
      },
      nighttime: {
        condition: { text: "晴", code: "100" },
        precipitation: { amount: { value: 0, unit: "mm" }, probability: 0.1, type: "none" },
        wind: { speed: { value: 3, unit: "m/s" } }
      }
    };
  });
  return {
    current: {
      metadata: { attributions: ["https://developer.qweather.com/attribution.html"] },
      validTime: new Date(now).toISOString().replace(/\.\d+Z$/, "Z"),
      condition: { text: "晴", code: "100" },
      temperature: { value: 9.2, unit: "°C" },
      feelsLike: { value: 8.1, unit: "°C" },
      humidity: 0.48,
      wind: { direction: { degree: 40, compass: "ne" }, speed: { value: 2.5, unit: "m/s" } },
      precipitation: { amount: { value: 0, unit: "mm" }, type: "none" }
    },
    hourly: {
      metadata: { attributions: ["https://developer.qweather.com/attribution.html"] },
      hours
    },
    daily: {
      metadata: { attributions: ["https://developer.qweather.com/attribution.html"] },
      days
    },
    geo: {
      code: "200",
      location: [{
        name: "上海",
        id: "101020100",
        lat: "31.23",
        lon: "121.47",
        adm2: "上海",
        adm1: "上海市",
        country: "中国",
        tz: "Asia/Shanghai",
        type: "city",
        rank: "11"
      }],
      refer: { sources: ["https://developer.qweather.com/attribution.html"] }
    }
  };
}

module.exports = { buildFixtures };
