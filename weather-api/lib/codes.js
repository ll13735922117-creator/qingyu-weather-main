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
  302: 95, 303: 95,
  304: 96,
  400: 71, 408: 71,
  401: 73, 409: 73,
  402: 75, 403: 75, 410: 75, 499: 75,
  404: 71, 405: 71, 406: 85,
  407: 85,
  900: 0, 901: 0, 999: 3
};

function wmoCode(code) {
  const n = Number(code);
  if (!Number.isFinite(n)) return 3;
  if (Object.prototype.hasOwnProperty.call(QW_TO_WMO, n)) return QW_TO_WMO[n];
  if (n >= 150 && n <= 153) return n === 150 ? 0 : n === 154 ? 3 : n === 151 ? 2 : 1;
  if (n >= 300 && n < 400) return 61;
  if (n >= 400 && n < 500) return 71;
  if (n >= 500 && n < 600) return 45;
  return 3;
}

function precipParts(precip) {
  const amount = Number(precip?.amount?.value);
  const mm = Number.isFinite(amount) ? amount : 0;
  const type = String(precip?.type || "none");
  if (type === "snow") return { rain: 0, showers: 0, snow: mm };
  if (type === "ice" || type === "mixed") return { rain: mm, showers: 0, snow: type === "mixed" ? mm : 0 };
  if (type === "rain") return { rain: mm, showers: 0, snow: 0 };
  return { rain: 0, showers: 0, snow: 0 };
}

function humidityPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n <= 1 ? Math.round(n * 1000) / 10 : n;
}

function popPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n <= 1 ? Math.round(n * 1000) / 10 : n;
}

function windKmh(speed) {
  const n = Number(speed?.value ?? speed);
  if (!Number.isFinite(n)) return null;
  const unit = String(speed?.unit || "m/s");
  if (unit.includes("km")) return n;
  return Math.round(n * 3.6 * 10) / 10;
}

module.exports = { wmoCode, precipParts, humidityPct, popPct, windKmh };
