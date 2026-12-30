"use strict";

const http = require("node:http");
const path = require("node:path");
const { Store, MAX_AGE } = require("./lib/store");
const { zonedParts } = require("./lib/time");
const { mapForecast, refreshCurrentFromHourly } = require("./lib/map");
const { getConfig, fetchForecastBundle, fetchGeo } = require("./lib/qweather");

class ServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function forecastParams(params) {
  function coordinate(name, limit) {
    const raw = params.get(name);
    if (params.getAll(name).length !== 1 || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw) ||
        Math.abs(Number(raw)) > limit) throw new ServiceError(400, "坐标无效");
    return Number(Number(raw).toFixed(2));
  }
  const lat = coordinate("latitude", 90);
  const lon = coordinate("longitude", 180);
  const zone = params.get("timezone");
  if (!zone || !/^[A-Za-z]/.test(zone) || params.getAll("timezone").length !== 1) {
    throw new ServiceError(400, "时区无效");
  }
  let timezone;
  try {
    timezone = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    throw new ServiceError(400, "时区无效");
  }
  return { lat, lon, timezone };
}

function createServer({ env = process.env, fetchImpl = global.fetch, now = Date.now } = {}) {
  const store = new Store({
    statePath: env.WEATHER_STATE_PATH || path.join(__dirname, ".state", "usage.json"),
    monthlyCap: Number(env.MONTHLY_REQUEST_CAP ?? 45000),
    now: now()
  });
  const allowed = new Set((env.ALLOWED_ORIGINS || "https://qingyutianqi.com,https://www.qingyutianqi.com")
    .split(",").map(s => s.trim()).filter(Boolean));
  const inflight = new Map();

  function config() {
    try { return getConfig(env); }
    catch { throw new ServiceError(503, "天气服务尚未配置完成"); }
  }

  function share(key, job) {
    if (inflight.has(key)) return inflight.get(key);
    if (inflight.size >= 64) throw new ServiceError(503, "天气服务繁忙");
    const pending = Promise.resolve().then(job).finally(() => inflight.delete(key));
    inflight.set(key, pending);
    return pending;
  }

  function reserve(count) {
    const settings = config();
    if (!store.reserve(count, settings.mode, now())) throw new ServiceError(429, "天气请求已达上限");
    return { config: settings, fetchImpl };
  }

  function forecast({ lat, lon, timezone }) {
    const key = [lat, lon, timezone].join(",");
    const time = now();
    const ttl = store.noteView(key, time);
    const hit = store.cache.get(key);
    const usable = (at, limit) => hit && at >= hit.savedAt && at - hit.savedAt < limit &&
      zonedParts(timezone, hit.savedAt).date === zonedParts(timezone, at).date;
    const cached = (at, cache) => ({ ...refreshCurrentFromHourly(hit.payload, at), cache, cacheTtlMs: ttl });
    if (usable(time, ttl)) return cached(time, "hit");

    return share(key, async () => {
      let payload;
      try {
        const bundle = await fetchForecastBundle({ lat, lon, ...reserve(3) });
        payload = mapForecast({ ...bundle, timezone, previous: hit?.payload, now: now() });
      } catch (error) {
        const at = now();
        if (usable(at, MAX_AGE)) return cached(at, error.status === 429 ? "stale-cap" : "stale-error");
        throw error;
      }
      payload.latitude = lat;
      payload.longitude = lon;
      store.remember(key, now(), payload);
      return { ...payload, cache: hit ? "refresh" : "miss", cacheTtlMs: ttl };
    });
  }

  function search(params) {
    const name = (params.get("name") || "").trim();
    const countryCode = (params.get("countryCode") || "").toUpperCase();
    const count = Math.min(20, Number(params.get("count") || 20));
    if (name.length > 100 || (countryCode && !/^[A-Z]{2}$/.test(countryCode)) ||
        !Number.isSafeInteger(count) || count < 1) throw new ServiceError(400, "地点参数无效");
    if (name.length < 2) return { results: [] };
    // GeoAPI permits live lookup only. Keep no results in memory or on disk.
    const key = JSON.stringify([name, countryCode, count]);
    return share(key, () => fetchGeo({ name, countryCode, count, ...reserve(1) }));
  }

  return http.createServer(async (req, res) => {
    function send(status, data) {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Vary": "Origin"
      });
      res.end(JSON.stringify(data));
    }
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!allowed.has(origin)) return send(403, { error: "来源无效" });
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    }
    if (req.method === "OPTIONS") return send(204);
    if (req.method !== "GET") return send(405, { error: "请求方法无效" });

    try {
      const { pathname, searchParams } = new URL(req.url, "http://localhost");
      if (pathname === "/health") {
        const { mode } = config();
        store.rotate(now());
        const { day, used, keyUsed } = store.usage;
        const cap = store.monthlyCap;
        return send(200, {
          ok: true, mode, month: day.slice(0, 7), used, cap, remaining: Math.max(0, cap - used),
          cacheEntries: store.cache.size,
          ...(mode === "key" && { dailyRemaining: 1000 - keyUsed })
        });
      }
      if (pathname === "/v1/forecast") {
        const result = await forecast(forecastParams(searchParams));
        return send(200, { ...result, monthlyUsed: store.usage.used, monthlyCap: store.monthlyCap });
      }
      if (pathname === "/v1/geo/search") return send(200, await search(searchParams));
      return send(404, { error: "无此接口" });
    } catch (error) {
      if (error instanceof ServiceError) return send(error.status, { ok: false, error: error.message });
      return send(502, { ok: false, error: "天气服务暂时不可用" });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8787);
  createServer().listen(port, "0.0.0.0", () => {
    console.log(`qingyu weather api on 0.0.0.0:${port}`);
  });
}

module.exports = { createServer };
