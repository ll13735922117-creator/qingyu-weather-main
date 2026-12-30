"use strict";

const fs = require("fs");
const path = require("path");

function monthKey(now = Date.now()) {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

class Store {
  constructor({ statePath, monthlyCap }) {
    this.statePath = statePath;
    this.monthlyCap = monthlyCap;
    this.cache = new Map();
    this.views = new Map();
    this.inflight = new Map();
    this.month = monthKey();
    this.used = 0;
    this.load();
  }

  load() {
    if (!this.statePath) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
      if (raw.month === this.month) this.used = Number(raw.used) || 0;
      if (raw.cache && typeof raw.cache === "object") {
        for (const [key, value] of Object.entries(raw.cache)) this.cache.set(key, value);
      }
    } catch {
      // First start or unreadable state: keep an empty in-memory cache.
    }
  }

  save() {
    if (!this.statePath) return;
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const cache = {};
    for (const [key, value] of this.cache) cache[key] = value;
    fs.writeFileSync(this.statePath, JSON.stringify({ month: this.month, used: this.used, cache }));
  }

  rotate(now = Date.now()) {
    const key = monthKey(now);
    if (key !== this.month) {
      this.month = key;
      this.used = 0;
    }
  }

  remaining(now = Date.now()) {
    this.rotate(now);
    return Math.max(0, this.monthlyCap - this.used);
  }

  canSpend(count, now = Date.now()) {
    return this.remaining(now) >= count;
  }

  spend(count, now = Date.now()) {
    this.rotate(now);
    this.used += count;
    this.save();
  }

  noteView(key, now = Date.now()) {
    const list = (this.views.get(key) || []).filter((t) => now - t < 864e5);
    list.push(now);
    this.views.set(key, list);
    return list.length;
  }

  ttlMs(viewCount) {
    if (viewCount >= 30) return 15 * 60 * 1000;
    if (viewCount >= 8) return 40 * 60 * 1000;
    return 3 * 60 * 60 * 1000;
  }
}

module.exports = { Store, monthKey };
