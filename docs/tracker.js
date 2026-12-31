// Turns noisy per-frame detections into a few trustworthy announcements.

export const isLimit = cls => /^\d+$/.test(cls);

/** Confirms a sign once it is seen `need` times, in a plausible path, within `windowMs`. */
export class SignTracker {
  constructor({ need = 3, windowMs = 1500, cooldownMs = 12000 } = {}) {
    Object.assign(this, { need, windowMs, cooldownMs });
    this.tracks = [];
    this.lastSaid = new Map();
  }
  /** @returns {string[]} classes newly confirmed by this frame */
  update(hits, now) {
    this.tracks = this.tracks.filter(t => now - t.at <= this.windowMs);
    const confirmed = [];
    const used = new Set();
    for (const h of hits) {
      const cx = h.x + h.w / 2, cy = h.y + h.h / 2;
      let t = this.tracks.find(t => !used.has(t) &&
        Math.hypot(cx - t.cx, cy - t.cy) < 60 + 3 * Math.max(h.w, t.w) &&
        h.w > t.w * 0.6 && h.w < t.w * 2.5);
      if (!t) this.tracks.push(t = { votes: [] });
      used.add(t);
      Object.assign(t, { cx, cy, w: h.w, at: now });
      t.votes = t.votes.filter(v => now - v.at <= this.windowMs);
      t.votes.push({ cls: h.cls, at: now });
      const same = t.votes.filter(v => v.cls === h.cls).length;
      // Majority matters: a sign flickering between 60 and 80 must not be announced.
      if (same < this.need || same < t.votes.length * 0.7) continue;
      const last = this.lastSaid.get(h.cls);
      this.lastSaid.set(h.cls, now);
      if (last === undefined || now - last > this.cooldownMs) confirmed.push(h.cls);
    }
    return confirmed;
  }
}

/** Says when the driver has been over the limit long enough to be worth a warning. */
export class SpeedMonitor {
  constructor({ tolerance = 4, holdMs = 2000, repeatMs = 20000 } = {}) {
    Object.assign(this, { tolerance, holdMs, repeatMs });
    this.limit = null; this.since = null; this.lastWarn = -Infinity;
  }
  setLimit(limit) { this.limit = limit; this.since = null; this.lastWarn = -Infinity; }
  isOver(kmh) { return this.limit !== null && kmh !== null && kmh > this.limit + this.tolerance; }
  /** @returns {boolean} true when a warning should be spoken now */
  update(kmh, now) {
    if (!this.isOver(kmh)) { this.since = null; return false; }
    this.since ??= now;
    if (now - this.since < this.holdMs || now - this.lastWarn < this.repeatMs) return false;
    this.lastWarn = now;
    return true;
  }
}
