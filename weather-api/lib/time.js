"use strict";

function parseTime(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? Math.round(value / 1000) : Math.round(value);
  }
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return parseTime(Number(text));
  const iso = text.endsWith("Z") || /[+-]\d\d:\d\d$/.test(text) ? text : text + "Z";
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.round(ms / 1000) : null;
}

// Reuse the formatter while mapping a location's hourly and daily records.
const formatters = new Map();
function zonedParts(timeZone, ms = Date.now()) {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit"
    });
    if (formatters.size >= 64) formatters.delete(formatters.keys().next().value);
    formatters.set(timeZone, fmt);
  }
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    stamp: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
  };
}

function utcOffsetSeconds(timeZone, ms = Date.now()) {
  const minute = ms - (ms % 60000);
  const local = zonedParts(timeZone, minute);
  const asUtc = Date.parse(local.stamp + ":00Z");
  return Math.round((asUtc - minute) / 1000);
}

function localDates(timeZone, days, now = Date.now()) {
  const start = zonedParts(timeZone, now).date;
  const base = Date.parse(start + "T00:00:00Z");
  return Array.from({ length: days }, (_, i) => new Date(base + i * 864e5).toISOString().slice(0, 10));
}

function hourFloor(epoch) {
  return Math.floor(epoch / 3600) * 3600;
}

module.exports = { parseTime, zonedParts, utcOffsetSeconds, localDates, hourFloor };
