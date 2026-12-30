"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const DAY = 86400000;
const MAX_AGE = 3 * 3600000;
const MAX_LOCATIONS = 1024;

function billingDay(now) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

function writeJSON(file, value) {
  const tmp = file + ".tmp";
  const fd = fs.openSync(tmp, "w", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function boundedSet(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size <= limit) return;
  const oldest = map.keys().next().value;
  map.delete(oldest);
  return oldest;
}

// One Node process per persistent volume. Keep the ledger separate so a
// reservation never rewrites every city's forecast or depends on a cache hit.
class Store {
  constructor({ statePath, monthlyCap = 45000, now = Date.now() }) {
    if (!Number.isSafeInteger(monthlyCap) || monthlyCap < 0) throw new Error("无效的月度上限");
    this.monthlyCap = monthlyCap;
    this.statePath = statePath;
    this.cacheDir = statePath + ".cache";
    this.cache = new Map();
    this.views = new Map();

    fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
    if (fs.existsSync(statePath)) {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const validCount = n => Number.isSafeInteger(n) && n >= 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.day) || new Date(raw.day).toISOString().slice(0, 10) !== raw.day ||
          !validCount(raw.used) ||
          !validCount(raw.keyUsed) || raw.keyUsed > raw.used) {
        throw new Error("天气用量文件无效");
      }
      this.usage = { day: raw.day, used: raw.used, keyUsed: raw.keyUsed };
      this.rotate(now);
    } else {
      if (fs.existsSync(this.cacheDir) || fs.existsSync(statePath + ".tmp")) {
        throw new Error("天气用量文件丢失");
      }
      this.usage = { day: billingDay(now), used: 0, keyUsed: 0 };
      writeJSON(statePath, this.usage);
    }

    fs.mkdirSync(this.cacheDir, { recursive: true, mode: 0o700 });
    for (const name of fs.readdirSync(this.cacheDir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(this.cacheDir, name);
      const { key, savedAt, payload, views } = JSON.parse(fs.readFileSync(file, "utf8"));
      if (this.cacheFile(key) !== file) throw new Error("天气缓存索引无效");
      if (now - savedAt < MAX_AGE && now >= savedAt && payload?.source === "qweather") {
        this.cache.set(key, { savedAt, payload });
        if (Array.isArray(views)) this.views.set(key, views.slice(-30));
      } else {
        fs.unlinkSync(file);
      }
    }
  }

  rotate(now) {
    const day = billingDay(now);
    if (day < this.usage.day) throw new Error("服务器日期早于用量记录");
    if (day === this.usage.day) return;
    if (day.slice(0, 7) !== this.usage.day.slice(0, 7)) this.usage.used = 0;
    this.usage.day = day;
    this.usage.keyUsed = 0;
  }

  // No await between checking, reserving and persisting. A failed upstream
  // call still costs one request, so no refunds on timeout or malformed data.
  reserve(count, mode, now) {
    this.rotate(now);
    const next = {
      day: this.usage.day,
      used: this.usage.used + count,
      keyUsed: this.usage.keyUsed + (mode === "key" ? count : 0)
    };
    if (next.used > this.monthlyCap || next.keyUsed > 1000) return false;
    writeJSON(this.statePath, next);
    this.usage = next;
    return true;
  }

  noteView(key, now) {
    const list = (this.views.get(key) || []).filter(t => now - t < DAY).slice(-29);
    list.push(now);
    boundedSet(this.views, key, list, MAX_LOCATIONS * 2);
    return (list.length >= 30 ? 15 : list.length >= 8 ? 40 : 180) * 60000;
  }

  cacheFile(key) {
    const id = createHash("sha256").update(key).digest("hex");
    return path.join(this.cacheDir, id + ".json");
  }

  remember(key, savedAt, payload) {
    const entry = { savedAt, payload };
    writeJSON(this.cacheFile(key), { key, ...entry, views: this.views.get(key) });
    const evicted = boundedSet(this.cache, key, entry, MAX_LOCATIONS);
    if (evicted) fs.unlinkSync(this.cacheFile(evicted));
  }
}

module.exports = { Store, MAX_AGE };
