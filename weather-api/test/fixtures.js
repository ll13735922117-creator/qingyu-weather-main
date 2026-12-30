"use strict";

const { zonedParts, localDates } = require("../lib/time");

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

function localMidnightUtc(timeZone, date) {
  for (let t = Date.parse(date + "T00:00:00Z") - 14 * 3600e3; t <= Date.parse(date + "T00:00:00Z") + 14 * 3600e3; t += 3600e3) {
    if (zonedParts(timeZone, t).stamp === date + "T00:00") return t;
  }
  return Date.parse(date + "T00:00:00Z");
}

function buildFixtures(now = Date.now(), timeZone = "Asia/Shanghai") {
  const start = Math.floor(now / 3600000) * 3600;
  const hours = [];
  for (let i = 0; i < 192; i++) {
    hours.push(hourItem(new Date((start + i * 3600) * 1000).toISOString().replace(".000Z", "Z"), 8 + (i % 7)));
  }
  const dates = localDates(timeZone, 8, now);
  const days = dates.map((date, i) => {
    const midnight = localMidnightUtc(timeZone, date);
    const sunrise = new Date(midnight + 7 * 3600e3);
    const sunset = new Date(midnight + 17 * 3600e3);
    return {
      forecastStartTime: new Date(midnight).toISOString().replace(".000Z", "Z"),
      forecastEndTime: new Date(midnight + 86400e3).toISOString().replace(".000Z", "Z"),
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
