"use strict";

const { authHeaders } = require("./auth");
const { countryCode } = require("./countries");

function apiHost(env = process.env) {
  const host = String(env.QWEATHER_API_HOST || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!host) throw Object.assign(new Error("缺少 QWEATHER_API_HOST"), { status: 500 });
  return host;
}

function coord(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n.toFixed(2);
}

async function qwFetch(pathname, env, fetchImpl = fetch) {
  const headers = authHeaders(env);
  if (!headers && env.QWEATHER_MOCK !== "1") {
    throw Object.assign(new Error("服务器尚未配置和风天气凭据"), { status: 503 });
  }
  const host = apiHost(env);
  const proto = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https";
  const url = `${proto}://${host}${pathname}`;
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json", "Accept-Encoding": "gzip", ...(headers || {}) }
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`和风天气 HTTP ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

async function fetchForecastBundle({ lat, lon, env, fetchImpl }) {
  const la = coord(lat);
  const lo = coord(lon);
  const q = "lang=zh&localTime=false";
  const [current, hourly, daily] = await Promise.all([
    qwFetch(`/weather/v1/current/${la}/${lo}?${q}`, env, fetchImpl),
    qwFetch(`/weather/v1/hourly/${la}/${lo}?hours=192&${q}`, env, fetchImpl),
    qwFetch(`/weather/v1/daily/${la}/${lo}?days=8&${q}`, env, fetchImpl)
  ]);
  return { current, hourly, daily, requests: 3 };
}

async function fetchGeo({ name, countryCode: range, count, env, fetchImpl }) {
  const params = new URLSearchParams({
    location: name,
    number: String(Math.min(20, Math.max(1, Number(count) || 10))),
    lang: "zh"
  });
  if (range) params.set("range", String(range).toLowerCase());
  const body = await qwFetch(`/geo/v2/city/lookup?${params}`, env, fetchImpl);
  const results = (body.location || []).map((item) => {
    const id = Number(item.id);
    const cc = countryCode(item.country, range);
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isSafeInteger(id) || id <= 0 || !cc || !Number.isFinite(lat) || !Number.isFinite(lon) || !item.tz) return null;
    return {
      id,
      name: item.name,
      latitude: lat,
      longitude: lon,
      country_code: cc,
      admin1: item.adm1 || item.adm2 || "",
      timezone: item.tz,
      feature_code: "PPL",
      population: Math.max(3000, Number(item.rank) * 1000 || 3000),
      elevation: 0
    };
  }).filter(Boolean);
  return {
    results,
    attributions: body.refer?.sources || ["https://developer.qweather.com/attribution.html"],
    requests: 1
  };
}

module.exports = { fetchForecastBundle, fetchGeo, apiHost, coord };
