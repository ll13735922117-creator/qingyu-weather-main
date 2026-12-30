"use strict";

// Map QWeather condition codes onto the WMO weather codes the existing UI already renders.
const QW_TO_WMO = {
  100: 0, 150: 0,
  102: 1, 103: 1, 152: 1, 153: 1,
  101: 2, 151: 2,
  104: 3, 154: 3,
  500: 45, 501: 45, 502: 45, 509: 45, 510: 45, 511: 45, 512: 45, 513: 45, 514: 45, 515: 45,
  503: 45, 504: 45, 507: 45, 508: 45,
  309: 51,
  305: 61, 314: 61, 399: 61,
  306: 63, 315: 63,
  307: 65, 308: 65, 310: 65, 311: 65, 312: 65, 316: 65, 317: 65, 318: 65,
  313: 66,
  300: 80, 301: 82,
  302: 95, 303: 97,
  304: 96,
  400: 71, 408: 71,
  401: 73, 409: 73,
  402: 75, 403: 75, 410: 75, 499: 71,
  404: 68, 405: 68, 406: 83,
  407: 85
};

function wmoCode(code) {
  const n = Number(code);
  if (code == null || !String(code).trim() || !Number.isInteger(n)) return null;
  if (Object.prototype.hasOwnProperty.call(QW_TO_WMO, n)) return QW_TO_WMO[n];
  if (n >= 300 && n < 400) return 61;
  if (n >= 400 && n < 500) return 71;
  if (n >= 500 && n < 600) return 45;
  // Unlabelled, non-precipitating fallback in the client ("暂无天气").
  return 4;
}

function precipParts(precip) {
  // QWeather reports water equivalent in mm, including for snow. Mixed
  // precipitation has no split, so keep its total in the wet bucket only.
  const mm = precip?.amount?.value;
  const type = precip?.type;
  if (Number.isFinite(mm) && mm >= 0 && (!precip.amount.unit || precip.amount.unit === "mm")) {
    if (type === "snow") return { rain: 0, showers: 0, snow: mm };
    if (mm === 0 || ["rain", "ice", "mixed"].includes(type)) return { rain: mm, showers: 0, snow: 0 };
  }
  return { rain: null, showers: null, snow: null };
}

function percentage(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1 ? Math.round(value * 1000) / 10 : null;
}

function windKmh(speed) {
  const n = speed?.value ?? speed;
  if (!Number.isFinite(n) || n < 0) return null;
  if (speed.unit === "km/h") return n;
  if (speed.unit && speed.unit !== "m/s") return null;
  return Math.round(n * 36) / 10;
}

module.exports = { wmoCode, precipParts, humidityPct: percentage, popPct: percentage, windKmh };
