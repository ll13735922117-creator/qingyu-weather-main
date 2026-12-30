"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("../server");
const { Store } = require("../lib/store");
const { buildFixtures } = require("./fixtures");

const forecast = "/v1/forecast?latitude=31.23&longitude=121.47&timezone=Asia/Shanghai";
const other = forecast.replace("31.23", "30.27");
const search = "/v1/geo/search?name=上海&count=8";
const minute = 60000;

function stateFile(t) {
  const temp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, "qingyu-weather-test-"));
  t.after(() => {
    if (path.dirname(fs.realpathSync(dir)) === temp && path.basename(dir).startsWith("qingyu-weather-test-")) {
      fs.rmSync(dir, { recursive: true });
    }
  });
  return path.join(dir, "usage.json");
}

async function setup(t, overrides = {}) {
  const env = {
    QWEATHER_API_HOST: "test.xy.qweatherapi.com",
    QWEATHER_API_KEY: randomUUID(),
    WEATHER_STATE_PATH: stateFile(t),
    ...overrides
  };
  const api = { calls: [], time: Date.parse("2026-12-30T04:00:00Z"), env };
  let server;
  let fixtures;
  let fixtureTime;

  async function fetchImpl(input) {
    const { pathname } = new URL(input);
    api.calls.push(pathname);
    await api.gate;
    if (api.fail) throw new Error("private upstream details");
    if (fixtureTime !== api.time) {
      fixtureTime = api.time;
      fixtures = buildFixtures(api.time);
    }
    const type = pathname.startsWith("/geo/") ? "geo" : pathname.split("/")[3];
    assert.ok(fixtures[type], pathname);
    return Response.json(fixtures[type]);
  }

  api.start = async () => {
    server = createServer({ env, fetchImpl, now: () => api.time });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  };
  api.stop = () => new Promise(resolve => server.close(resolve));
  api.get = async (route, origin) => {
    const res = await fetch("http://127.0.0.1:" + server.address().port + route,
      { headers: origin ? { Origin: origin } : {} });
    return { status: res.status, body: await res.json(), origin: res.headers.get("access-control-allow-origin") };
  };
  // Hold the injected upstream until every client has entered the HTTP handler.
  api.parallel = async routes => {
    let count = 0;
    api.gate = new Promise(resolve => {
      const seen = () => {
        if (++count === routes.length) {
          server.off("request", seen);
          resolve();
        }
      };
      server.on("request", seen);
    });
    return Promise.all(routes.map(route => api.get(route)));
  };
  await api.start();
  t.after(() => api.stop());
  return api;
}

test("one upstream bundle for concurrent visitors, rounded coordinates and force cannot bypass cache", async t => {
  const api = await setup(t);
  const responses = await api.parallel([forecast, forecast, forecast.replace("31.23", "31.231")]);
  assert.ok(responses.every(r => r.status === 200 && r.body.current.temperature_2m === 9.2));
  assert.equal(responses[0].body.monthlyCap, 45000);
  assert.equal((await api.get(forecast + "&force=1")).body.cache, "hit");
  assert.equal(api.calls.length, 3);
  await api.stop();
  await api.start();
  assert.equal((await api.get(forecast)).body.cache, "hit");
  assert.equal((await api.get("/health")).body.used, 3);
  assert.equal(api.calls.length, 3);
});

test("24-hour popularity changes refresh intervals only on demand", async t => {
  const api = await setup(t);
  assert.equal((await api.get(forecast)).body.cacheTtlMs, 180 * minute);
  for (let i = 2; i <= 7; i++) await api.get(forecast);
  api.time += 40 * minute;
  assert.equal(api.calls.length, 3);
  const warm = await api.get(forecast);
  assert.equal(warm.body.cacheTtlMs, 40 * minute);
  assert.equal(warm.body.cache, "refresh");
  for (let i = 9; i <= 29; i++) await api.get(forecast);
  api.time += 15 * minute;
  assert.equal(api.calls.length, 6);
  const hot = await api.get(forecast);
  assert.equal(hot.body.cacheTtlMs, 15 * minute);
  assert.equal(hot.body.cache, "refresh");
  assert.equal(api.calls.length, 9);
  api.time += 24 * 60 * minute;
  assert.equal((await api.get(forecast)).body.cacheTtlMs, 180 * minute);
  assert.equal(api.calls.length, 12);
});

test("a new local day invalidates even a one-minute-old forecast", async t => {
  const api = await setup(t);
  api.time = Date.parse("2026-12-30T15:59:00Z");
  assert.equal((await api.get(forecast)).body.cache, "miss");
  api.time += minute;
  assert.equal((await api.get(forecast)).body.cache, "refresh");
  assert.equal(api.calls.length, 6);
});

test("distinct locations cannot overspend concurrently, blocked jobs release on month rollover", async t => {
  const api = await setup(t, { MONTHLY_REQUEST_CAP: "3" });
  const results = await api.parallel([forecast, other]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 429]);
  const blocked = results[0].status === 429 ? forecast : other;
  const allowed = blocked === forecast ? other : forecast;
  assert.equal((await api.get(allowed)).body.cache, "hit");
  assert.equal((await api.get(blocked)).status, 429);
  assert.equal((await api.get(search)).status, 429);
  assert.equal(api.calls.length, 3);
  api.time = Date.parse("2026-12-31T16:00:00Z");
  assert.equal((await api.get(blocked)).status, 200);
  assert.equal(api.calls.length, 6);
});

test("failed requests count toward the limit and do not expose upstream errors", async t => {
  const api = await setup(t, { MONTHLY_REQUEST_CAP: "3" });
  api.fail = true;
  const res = await api.get(forecast);
  assert.equal(res.status, 502);
  assert.doesNotMatch(JSON.stringify(res.body), /private upstream details/);
  api.fail = false;
  assert.equal((await api.get(forecast)).status, 429);
  assert.equal(api.calls.length, 3);
});

test("quota fallback is explicit, bounded and never served on another local date", async t => {
  const api = await setup(t, { MONTHLY_REQUEST_CAP: "3" });
  for (let i = 0; i < 7; i++) await api.get(forecast);
  api.time += 45 * minute;
  assert.equal((await api.get(forecast)).body.cache, "stale-cap");
  api.time += 135 * minute;
  assert.equal((await api.get(forecast)).status, 429);
  api.time += 60 * minute;
  assert.equal((await api.get(forecast)).status, 429);
  assert.equal(api.calls.length, 3);
});

test("failed refresh uses recent forecasts only until local midnight", async t => {
  const api = await setup(t);
  api.time = Date.parse("2026-12-30T15:00:00Z");
  for (let i = 0; i < 7; i++) await api.get(forecast);
  api.fail = true;
  api.time += 40 * minute;
  assert.equal((await api.get(forecast)).body.cache, "stale-error");
  api.time += 20 * minute;
  assert.equal((await api.get(forecast)).status, 502);
  assert.equal(api.calls.length, 9);
});

test("GeoAPI coalesces only simultaneous lookups, uses the same budget and never stores results", async t => {
  const api = await setup(t, { MONTHLY_REQUEST_CAP: "4" });
  const [a, b] = await api.parallel([search, search]);
  assert.equal(a.body.results[0].country_code, "CN");
  assert.equal(b.body.results[0].timezone, "Asia/Shanghai");
  assert.equal(a.body.results[0].feature_code, "PPL");
  assert.equal(api.calls.length, 1);
  assert.equal((await api.get(search)).status, 200);
  assert.equal(api.calls.length, 2);
  assert.equal((await api.get(forecast)).status, 429);
  assert.equal((await api.get("/health")).body.cacheEntries, 0);
  assert.deepEqual(fs.readdirSync(api.env.WEATHER_STATE_PATH + ".cache"), []);
});

test("invalid inputs, unapproved origins and missing credentials never spend quota", async t => {
  const api = await setup(t, { QWEATHER_API_KEY: "" });
  for (const route of [
    forecast.replace("31.23", ""), forecast.replace("latitude=31.23&", ""),
    forecast.replace("121.47", "181"), forecast.replace("Asia/Shanghai", "unknown"),
    forecast.replace("&timezone=Asia/Shanghai", ""), forecast + "&latitude=15"
  ]) assert.equal((await api.get(route)).status, 400);
  assert.equal((await api.get(forecast, "https://example.org")).status, 403);
  const health = await api.get("/health", "https://qingyutianqi.com");
  assert.equal(health.origin, "https://qingyutianqi.com");
  assert.equal(health.status, 503);
  assert.equal(health.body.ok, false);
  assert.equal((await api.get(forecast)).status, 503);
  assert.equal(api.calls.length, 0);
});

test("API key daily limit and monthly accounting use UTC+8 and survive restarts", t => {
  const statePath = stateFile(t);
  const now = Date.parse("2026-12-30T15:59:59Z");
  const first = new Store({ statePath, now });
  assert.equal(first.reserve(999, "key", now), true);
  const next = new Store({ statePath, now });
  assert.equal(next.reserve(3, "key", now), false);
  assert.equal(next.reserve(1, "key", now), true);
  assert.equal(next.reserve(1, "key", now), false);
  assert.equal(next.reserve(3, "jwt", now), true);
  assert.equal(next.reserve(3, "key", now + 1000), true);
  assert.equal(next.usage.used, 1006);
  assert.equal(next.usage.keyUsed, 3);
});

test("corrupt or missing ledger fails closed", t => {
  const statePath = stateFile(t);
  new Store({ statePath });
  fs.writeFileSync(statePath, "{}");
  assert.throws(() => new Store({ statePath }));
  fs.writeFileSync(statePath, JSON.stringify({ day: "2026-02-30", used: 300, keyUsed: 4 }));
  assert.throws(() => new Store({ statePath }));
  fs.writeFileSync(statePath, "{");
  assert.throws(() => new Store({ statePath }));
  fs.unlinkSync(statePath);
  assert.throws(() => new Store({ statePath }));
});
