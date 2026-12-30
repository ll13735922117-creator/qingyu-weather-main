"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { buildFixtures } = require("./fixtures");
const { mapForecast } = require("../lib/map");

const read = name => fs.readFileSync(path.join(__dirname, "../..", name), "utf8");
const city = { lat: 31.231, lon: 121.473, timezone: "Asia/Shanghai", id: "shanghai" };
const start = Date.parse("2026-12-30T04:12:00Z");
function browser(address, weather = {}, now = start) {
  const requests = [];
  const storage = new Map();
  const ctx = vm.createContext({
    window: { QINGYU_WEATHER_API: address },
    location: { hostname: "qingyutianqi.com" },
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k,v) => storage.set(k,v)
    },
    AbortController, URL, URLSearchParams, setTimeout, clearTimeout,
    Date: class extends Date { static now() { return now; } },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return Response.json(weather);
    }
  });
  vm.runInContext(read("weather-config.js"), ctx);
  vm.runInContext(read("weather-client.js"), ctx);
  return { ...ctx.window.QingyuWeather, requests, storage };
}

test("all entries load the same adapter and cache version, keeping the engine retry", () => {
  const html = read("index.html");
  assert.equal(read("go/index.html"), html.replaceAll('"./','"../'));
  const sw = read("sw.js");
  const version = sw.match(/const version='([^']+)'/)[1];
  for (const script of ["weather-config.js","weather-client.js"]) {
    assert.ok(sw.includes("'" + script + "'"));
    for (const file of ["index.html","go/index.html","m/index.html"]) {
      const text = read(file);
      assert.ok(text.includes(script + "?v=" + version));
      assert.match(text, /不是当地气象台的原始预报/);
      assert.doesNotMatch(text, /open-meteo|QWEATHER_PRIVATE_KEY|QWEATHER_API_KEY/i);
    }
  }
  assert.ok(html.includes("engine.js?v=" + version));
  assert.ok(html.includes("&retry=1"));
});

test("incomplete configuration blocks both kinds of network request", async () => {
  for (const url of ["", "http://127.0.0.1", "http://example.org", "https://example.org/?x=1"]) {
    const app = browser(url);
    await assert.rejects(app.getWeather(city));
    await assert.rejects(app.lookup("上海"));
    assert.equal(app.requests.length, 0);
  }
});

test("local cache is provider-specific, and refresh does not send force upstream", async () => {
  const payload = mapForecast({ ...buildFixtures(start), now:start, timezone:city.timezone });
  const app = browser("https://example.org/api/",payload);
  app.storage.set("qingyu.weather-v4.shanghai", JSON.stringify({
    ms:start, data:{...payload,current:{...payload.current, temperature_2m: -50}}
  }));
  assert.equal((await app.getWeather(city)).current.temp,9.2);
  assert.equal((await app.getWeather(city)).source,"cached");
  assert.equal(app.requests.length,1);
  await app.getWeather(city, { force:true });
  assert.equal(app.requests.length,2);
  for (const request of app.requests) {
    assert.equal(request.url,"https://example.org/api/v1/forecast?latitude=31.23&longitude=121.47&timezone=Asia%2FShanghai");
    assert.equal(request.options.credentials,"omit");
  }
});

test("first visit, near midnight, UTC offset changes, and a prior-hour observation all keep seven days", async () => {
  for (const [timezone, iso] of [
    ["America/New_York","2026-03-07T17:03Z"],
    ["America/New_York","2026-10-31T16:03Z"],
    ["Asia/Shanghai","2026-12-30T15:55Z"],
    ["Asia/Kathmandu","2026-12-30T06:18Z"]
  ]) {
    const now = Date.parse(iso);
    const raw = buildFixtures(now,timezone);
    raw.current.validTime = new Date(now - 5 * 60000).toISOString();
    const data = mapForecast({ ...raw, timezone, now });
    const result = await browser("https://example.org",data,now).getWeather({...city,timezone});
    assert.equal(result.days.length,7);
    assert.ok(result.hours.length >= 144);
    assert.ok(result.days[0].count > 0 && result.days[0].count < 24);
    assert.ok(result.days.slice(1).every(day=>day.count>=23 && day.count<=25));
  }
});
