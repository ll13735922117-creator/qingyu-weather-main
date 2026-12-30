"use strict";

const { authHeaders } = require("./auth");
const { countryCode } = require("./countries");
const { createHash } = require("node:crypto");

function apiHost(env = process.env) {
  const host = String(env.QWEATHER_API_HOST || "").trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/$/, "");
  if (!/^(?:[a-z0-9-]+\.)+qweatherapi\.com$/.test(host)) throw new Error("API Host 无效");
  return host;
}

function getConfig(env = process.env) {
  try {
    const host = apiHost(env);
    const headers = authHeaders(env);
    if (headers) return { host, headers, mode: headers.Authorization ? "jwt" : "key" };
  } catch {
    // Never surface key-parsing diagnostics or environment values.
  }
  throw Object.assign(new Error("和风天气服务配置不可用"), { status: 503 });
}

function coord(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n.toFixed(2);
}

async function qwFetch(pathname, { host, headers }, fetchImpl = fetch) {
  const url = "https://" + host + pathname;
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json", "Accept-Encoding": "gzip", ...headers },
    signal: AbortSignal.timeout(9500),
    redirect: "error"
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error("上游暂时不可用");
  }
  return res.json();
}

async function fetchForecastBundle({ lat, lon, env, fetchImpl, config = getConfig(env) }) {
  const la = coord(lat);
  const lo = coord(lon);
  const q = "lang=zh&localTime=false";
  const [current, hourly, daily] = await Promise.all([
    qwFetch(`/weather/v1/current/${la}/${lo}?${q}`, config, fetchImpl),
    qwFetch(`/weather/v1/hourly/${la}/${lo}?hours=192&${q}`, config, fetchImpl),
    qwFetch(`/weather/v1/daily/${la}/${lo}?days=8&${q}`, config, fetchImpl)
  ]);
  return { current, hourly, daily, requests: 3 };
}

// The legacy favorites format only accepts numeric identifiers up to 12 digits.
function placeId(value) {
  const id = String(value ?? "");
  if (/^[1-9]\d{0,11}$/.test(id)) return Number(id);
  if (!/^[a-z0-9_-]{2,64}$/i.test(id)) return null;
  return 800000000000 + createHash("sha256").update(id).digest().readUIntBE(0, 5) % 200000000000;
}

async function fetchGeo({ name, countryCode: range, count, env, fetchImpl, config = getConfig(env) }) {
  const params = new URLSearchParams({
    location: name,
    number: String(Math.min(20, Math.max(1, Number(count) || 10))),
    lang: "zh"
  });
  if (range) params.set("range", String(range).toLowerCase());
  const body = await qwFetch(`/geo/v2/city/lookup?${params}`, config, fetchImpl);
  if (!["200", "204"].includes(String(body.code))) throw new Error("地点查询失败");
  const results = (body.location || []).map((item) => {
    const id = placeId(item.id);
    const cc = countryCode(item.country, range);
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!id || !item.name || !cc || !Number.isFinite(lat) || !Number.isFinite(lon) ||
        Math.abs(lat) > 90 || Math.abs(lon) > 180 || !item.tz) return null;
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
    attributions: [body.refer?.sources, body.refer?.license, body.metadata?.attributions].flat().filter(Boolean),
    requests: 1
  };
}

module.exports = { fetchForecastBundle, fetchGeo, apiHost, coord, getConfig };
