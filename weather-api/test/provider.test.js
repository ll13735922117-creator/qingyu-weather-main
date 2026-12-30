"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, randomUUID, verify } = require("node:crypto");
const { getConfig, fetchForecastBundle, fetchGeo } = require("../lib/qweather");
const { buildFixtures } = require("./fixtures");

const host = "test.xy.qweatherapi.com";
const env = { QWEATHER_API_HOST: host, QWEATHER_API_KEY: randomUUID() };

test("JWT takes priority, authenticates all three requests, and keeps credentials off URLs", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const config = getConfig({
    ...env, QWEATHER_KID: "test-id", QWEATHER_ISS: "test-developer", QWEATHER_SUB: "test-project",
    QWEATHER_PRIVATE_KEY: privateKey.export({ format: "pem", type: "pkcs8" }).replaceAll("\n", "\\n")
  });
  assert.equal(config.mode, "jwt");
  assert.equal(Object.hasOwn(config.headers, "X-QW-Api-Key"), false);
  const [header, payload, signature] = config.headers.Authorization.slice(7).split(".");
  const decode = part => JSON.parse(Buffer.from(part, "base64url"));
  assert.deepEqual(decode(header), { alg: "EdDSA", kid: "test-id" });
  const claims = decode(payload);
  assert.equal(claims.iss, "test-developer");
  assert.equal(claims.sub, "test-project");
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp - claims.iat <= 3600);
  assert.ok(verify(null, Buffer.from(header + "." + payload), publicKey, Buffer.from(signature, "base64url")));
  const paths = [];
  const fetchImpl = async (url, options) => {
    assert.ok(options.headers.Authorization === config.headers.Authorization);
    assert.equal(options.redirect, "error");
    const request = new URL(url);
    assert.equal(request.origin, "https://" + host);
    assert.ok([...request.searchParams.keys()].every(k => ["lang","localTime","hours","days"].includes(k)));
    paths.push(request.pathname + request.search);
    return Response.json({});
  };
  await fetchForecastBundle({ lat: 31.231, lon: 121.473, config, fetchImpl });
  assert.deepEqual(paths, ["current", "hourly", "daily"].map((kind, i) =>
    "/weather/v1/" + kind + "/31.23/121.47?" + ["","hours=192&","days=8&"][i] + "lang=zh&localTime=false"));
});

test("invalid host and partially configured JWT cannot silently fall back to API KEY", () => {
  assert.equal(getConfig(env).mode, "key");
  for (const patch of [
    { QWEATHER_API_HOST: "http://" + host }, { QWEATHER_API_HOST: host + "@example.org" },
    { QWEATHER_API_HOST: host + "/path" }, { QWEATHER_SUB:"test" }, { QWEATHER_API_KEY: "" }
  ]) assert.throws(() => getConfig({...env, ...patch}), { status: 503 });
});

test("GeoAPI accepts nonnumeric IDs, limits result count, preserves attributions and detects errors", async () => {
  const body = buildFixtures().geo;
  body.location.push({ ...body.location[0], id:"NZ-Abc34", country:"挪威", name:"奥斯陆", tz:"Europe/Oslo" });
  body.refer.license = ["测试许可"];
  const fetchImpl = async url => {
    const u = new URL(url);
    assert.equal(u.pathname, "/geo/v2/city/lookup");
    assert.equal(u.searchParams.get("number"), "20");
    assert.equal(u.searchParams.get("location"), "奥斯陆");
    return Response.json(body);
  };
  const args = { env, fetchImpl, name:"奥斯陆", count:32 };
  const { results, attributions } = await fetchGeo(args);
  assert.equal(results[0].id, 101020100);
  assert.equal(results[1].country_code, "NO");
  assert.equal(results[1].id, (await fetchGeo(args)).results[1].id);
  assert.match(String(results[1].id), /^\d{12}$/);
  assert.ok(attributions.includes("测试许可"));
  body.code = "403";
  await assert.rejects(fetchGeo(args), /查询失败/);
});
