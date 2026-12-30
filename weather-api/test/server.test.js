"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { buildFixtures } = require("./fixtures");

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

describe("shared cache and monthly cap", () => {
  let mock;
  let api;
  let mockPort;
  let apiPort;
  let upstream = 0;
  const fixtures = buildFixtures();

  before(async () => {
    mock = http.createServer((req, res) => {
      upstream += 1;
      res.setHeader("Content-Type", "application/json");
      if (req.url.startsWith("/weather/v1/current/")) return res.end(JSON.stringify(fixtures.current));
      if (req.url.startsWith("/weather/v1/hourly/")) return res.end(JSON.stringify(fixtures.hourly));
      if (req.url.startsWith("/weather/v1/daily/")) return res.end(JSON.stringify(fixtures.daily));
      if (req.url.startsWith("/geo/v2/city/lookup")) return res.end(JSON.stringify(fixtures.geo));
      res.statusCode = 404;
      res.end("{}");
    });
    mockPort = await listen(mock);

    process.env.QWEATHER_API_HOST = `127.0.0.1:${mockPort}`;
    process.env.QWEATHER_API_KEY = "test-key-not-real";
    process.env.QWEATHER_MOCK = "1";
    process.env.MONTHLY_REQUEST_CAP = "6";
    process.env.PORT = "0";
    process.env.ALLOWED_ORIGINS = "*";

    // The client always uses https. Point fetch at the local mock instead.
    const original = global.fetch;
    global.fetch = (url, opts) => {
      const u = new URL(url);
      if (u.protocol === "https:" && (u.pathname.startsWith("/weather/") || u.pathname.startsWith("/geo/"))) {
        return original(`http://127.0.0.1:${mockPort}${u.pathname}${u.search}`, opts);
      }
      return original(url, opts);
    };
    global.__originalFetch = original;

    delete require.cache[require.resolve("../server")];
    api = require("../server").server;
    apiPort = await listen(api);
  });

  after(async () => {
    await new Promise((r) => api.close(r));
    await new Promise((r) => mock.close(r));
  });

  async function get(path) {
    const res = await global.__originalFetch(`http://127.0.0.1:${apiPort}${path}`);
    return { status: res.status, body: await res.json() };
  }

  it("fetches QWeather once and serves the shared cache to the next visitor", async () => {
    const first = await get("/v1/forecast?latitude=31.23&longitude=121.47&timezone=Asia/Shanghai");
    if (first.status !== 200) console.error(first.body);
    assert.equal(first.status, 200);
    assert.equal(first.body.cache, "miss");
    assert.equal(first.body.current.temperature_2m, 9.2);
    const usedAfterFirst = upstream;
    assert.equal(usedAfterFirst, 3);

    const second = await get("/v1/forecast?latitude=31.23&longitude=121.47&timezone=Asia/Shanghai");
    assert.equal(second.status, 200);
    assert.equal(second.body.cache, "hit");
    assert.equal(upstream, 3);
  });

  it("stops calling QWeather after the monthly cap", async () => {
    const other = await get("/v1/forecast?latitude=39.90&longitude=116.40&timezone=Asia/Shanghai");
    assert.equal(other.status, 200);
    assert.equal(upstream, 6);

    const blocked = await get("/v1/forecast?latitude=23.13&longitude=113.26&timezone=Asia/Shanghai");
    assert.equal(blocked.status, 429);
    assert.equal(upstream, 6);

    const cached = await get("/v1/forecast?latitude=31.23&longitude=121.47&timezone=Asia/Shanghai");
    assert.equal(cached.status, 200);
    assert.equal(cached.body.cache, "hit");
    assert.equal(upstream, 6);
  });

  it("maps city lookup into the existing online-search shape", async () => {
    process.env.MONTHLY_REQUEST_CAP = "20";
    const { store } = require("../server");
    store.monthlyCap = 20;
    const geo = await get("/v1/geo/search?name=上海&count=8");
    assert.equal(geo.status, 200);
    assert.equal(geo.body.results[0].country_code, "CN");
    assert.equal(geo.body.results[0].feature_code, "PPL");
    assert.equal(geo.body.results[0].timezone, "Asia/Shanghai");
  });
});
