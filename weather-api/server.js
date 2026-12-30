"use strict";

const http = require("http");
const { URL } = require("url");
const { Store } = require("./lib/store");
const { mapForecast, refreshCurrentFromHourly } = require("./lib/map");
const { fetchForecastBundle, fetchGeo } = require("./lib/qweather");

const PORT = Number(process.env.PORT || 8787);
const MONTHLY_CAP = Number(process.env.MONTHLY_REQUEST_CAP || 45000);
const STATE_PATH = process.env.WEATHER_STATE_PATH || "";
const ALLOWED = (process.env.ALLOWED_ORIGINS || "https://qingyutianqi.com,https://www.qingyutianqi.com,http://localhost:8080,http://127.0.0.1:8080")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const store = new Store({ statePath: STATE_PATH, monthlyCap: MONTHLY_CAP });
const fetchImpl = global.fetch;

function originAllowed(origin) {
  if (!origin) return true;
  if (ALLOWED.includes("*") || ALLOWED.includes(origin)) return true;
  try {
    const url = new URL(origin);
    return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function send(res, status, body, origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Methods": "GET,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };
  if (origin && originAllowed(origin)) headers["Access-Control-Allow-Origin"] = origin;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function cacheKey(lat, lon, timezone) {
  return `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)},${timezone}`;
}

async function loadForecast({ lat, lon, timezone, force }) {
  const key = cacheKey(lat, lon, timezone);
  const views = store.noteView(key);
  const ttl = store.ttlMs(views);
  const hit = store.cache.get(key);
  const now = Date.now();
  if (!force && hit && now - hit.savedAt < ttl) {
    return { payload: refreshCurrentFromHourly(hit.payload, now), cache: "hit", ttl, views, used: store.used };
  }
  if (store.inflight.has(key)) return store.inflight.get(key);

  const job = (async () => {
    if (!store.canSpend(3)) {
      if (hit) return { payload: refreshCurrentFromHourly(hit.payload, now), cache: "stale-cap", ttl, views, used: store.used };
      const err = new Error("本月天气请求已达上限");
      err.status = 429;
      throw err;
    }
    try {
      const bundle = await fetchForecastBundle({ lat, lon, env: process.env, fetchImpl });
      store.spend(bundle.requests);
      const payload = mapForecast({
        current: bundle.current,
        hourly: bundle.hourly,
        daily: bundle.daily,
        timezone,
        previous: hit?.payload,
        now
      });
      payload.latitude = Number(lat);
      payload.longitude = Number(lon);
      store.cache.set(key, { savedAt: now, payload });
      store.save();
      return { payload, cache: hit ? "refresh" : "miss", ttl, views, used: store.used };
    } catch (err) {
      if (hit) return { payload: refreshCurrentFromHourly(hit.payload, now), cache: "stale-error", ttl, views, used: store.used };
      throw err;
    } finally {
      store.inflight.delete(key);
    }
  })();
  store.inflight.set(key, job);
  return job;
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || "";
  if (req.method === "OPTIONS") return send(res, 204, {}, origin);
  if (req.method !== "GET") return send(res, 405, { error: "method" }, origin);

  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/health") {
      return send(res, 200, {
        ok: true,
        month: store.month,
        used: store.used,
        cap: MONTHLY_CAP,
        remaining: store.remaining(),
        cacheEntries: store.cache.size
      }, origin);
    }

    if (url.pathname === "/v1/forecast") {
      const lat = Number(url.searchParams.get("latitude"));
      const lon = Number(url.searchParams.get("longitude"));
      const timezone = url.searchParams.get("timezone") || "auto";
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return send(res, 400, { error: "坐标无效" }, origin);
      }
      let tz = timezone;
      if (tz === "auto") tz = "UTC";
      try { new Intl.DateTimeFormat("en", { timeZone: tz }); }
      catch { return send(res, 400, { error: "时区无效" }, origin); }
      const force = url.searchParams.get("force") === "1";
      const result = await loadForecast({ lat, lon, timezone: tz, force });
      return send(res, 200, {
        ...result.payload,
        cache: result.cache,
        cacheTtlMs: result.ttl,
        monthlyUsed: result.used,
        monthlyCap: MONTHLY_CAP
      }, origin);
    }

    if (url.pathname === "/v1/geo/search") {
      const name = (url.searchParams.get("name") || "").trim();
      if (name.length < 2) return send(res, 200, { results: [] }, origin);
      const geoKey = `geo:${name}:${url.searchParams.get("countryCode") || ""}`;
      const hit = store.cache.get(geoKey);
      if (hit && Date.now() - hit.savedAt < 7 * 864e5) {
        return send(res, 200, hit.payload, origin);
      }
      if (!store.canSpend(1)) {
        if (hit) return send(res, 200, hit.payload, origin);
        return send(res, 429, { error: "本月天气请求已达上限", results: [] }, origin);
      }
      const payload = await fetchGeo({
        name,
        countryCode: url.searchParams.get("countryCode") || "",
        count: url.searchParams.get("count") || 20,
        env: process.env,
        fetchImpl
      });
      store.spend(payload.requests);
      store.cache.set(geoKey, { savedAt: Date.now(), payload });
      store.save();
      return send(res, 200, payload, origin);
    }

    return send(res, 404, { error: "not found" }, origin);
  } catch (err) {
    const status = err.status && err.status >= 400 ? err.status : 502;
    return send(res, status, { error: err.message || "天气服务暂时不可用" }, origin);
  }
});

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`qingyu weather api on 0.0.0.0:${PORT}`);
  });
}

module.exports = { server, store, loadForecast };
