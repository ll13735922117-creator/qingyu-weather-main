"use strict";

const crypto = require("crypto");

function b64url(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function normalizePem(pem) {
  return String(pem || "").replace(/\\n/g, "\n").trim();
}

function createJwt({ privateKey, kid, iss, sub, now = Math.floor(Date.now() / 1000) }) {
  const header = b64url(JSON.stringify({ alg: "EdDSA", kid }));
  const payload = b64url(JSON.stringify({ iss, sub, iat: now - 30, exp: now + 900 }));
  const data = `${header}.${payload}`;
  const key = crypto.createPrivateKey(normalizePem(privateKey));
  const signature = crypto.sign(null, Buffer.from(data), key);
  return `${data}.${b64url(signature)}`;
}

function authHeaders(env = process.env) {
  if (env.QWEATHER_API_KEY) {
    return { "X-QW-Api-Key": env.QWEATHER_API_KEY };
  }
  if (env.QWEATHER_PRIVATE_KEY && env.QWEATHER_KID && env.QWEATHER_ISS && env.QWEATHER_SUB) {
    const token = createJwt({
      privateKey: env.QWEATHER_PRIVATE_KEY,
      kid: env.QWEATHER_KID,
      iss: env.QWEATHER_ISS,
      sub: env.QWEATHER_SUB
    });
    return { Authorization: `Bearer ${token}` };
  }
  return null;
}

module.exports = { createJwt, authHeaders, normalizePem };
