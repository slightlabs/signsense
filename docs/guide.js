// Follows a route: where am I on it, what is the next turn, when to speak. No browser APIs.

const RAD = Math.PI / 180, M = 111320; // metres per degree of latitude

/** Google-style encoded line with 6 decimals, as Valhalla sends it. */
export function decodeLine(s) {
  const out = []; let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, b, k = 0; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << k; k += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { lat += next(); lon += next(); out.push({ lat: lat / 1e6, lon: lon / 1e6 }); }
  return out;
}

const ICON = { 9: '↗', 10: '→', 11: '↘', 12: '↷', 13: '↶', 14: '↙', 15: '←', 16: '↖', 18: '↗', 19: '↖', 20: '↗', 21: '↖', 23: '↗', 24: '↖', 26: '↻', 27: '↗', 37: '↗', 38: '↖' };
const ROUNDABOUT = 26, ROUNDABOUT_EXIT = 27;
const isArrival = t => t >= 4 && t <= 6;

export class Guide {
  constructor(trip, destination) {
    this.destination = destination;
    const leg = trip.legs[0], line = decodeLine(leg.shape);
    this.pts = [];
    let d = 0;
    line.forEach((p, i) => {
      if (i) d += distance(line[i - 1], p);
      this.pts.push({ ...p, d });
    });
    this.length = d;
    this.turns = leg.maneuvers.slice(1).map(m => ({ type: m.type, at: this.pts[m.begin_shape_index].d,
      icon: isArrival(m.type) ? '⚑' : ICON[m.type] || '↑', street: m.street_names?.join(' / ') || '', text: m.instruction,
      early: m.verbal_transition_alert_instruction || m.instruction, late: m.verbal_pre_transition_instruction || m.instruction, said: 0 }));
    this.first = leg.maneuvers[0].instruction;
    this.along = 0; this.offCount = 0; this.arrived = false;
  }
  #flat(p, o) { return { x: (p.lon - o.lon) * M * Math.cos(o.lat * RAD), y: (p.lat - o.lat) * M }; }

  /** Closest point on the route within [from, to] metres along it. */
  #snap(pos, from, to) {
    let best = { off: Infinity, along: this.along };
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i];
      if (b.d < from) continue;
      if (a.d > to) break;
      const p = this.#flat(a, pos), q = this.#flat(b, pos), dx = q.x - p.x, dy = q.y - p.y, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, -(p.x * dx + p.y * dy) / l)) : 0;
      const off = Math.hypot(p.x + t * dx, p.y + t * dy);
      if (off < best.off) best = { off, along: a.d + t * (b.d - a.d) };
    }
    return best;
  }

  /**
   * Feed one GPS fix. @param pos {lat, lon, accuracy, speed (m/s or null)}
   * @returns {{say: string|null, offRoute: boolean}}
   */
  update(pos) {
    if (this.arrived) return { say: null, offRoute: false };
    const speed = pos.speed || 0, slack = 25 + Math.min(pos.accuracy || 0, 40);
    // Look near the last position first, so a route that crosses itself does not jump ahead.
    let s = this.#snap(pos, this.along - 40, this.along + 150 + speed * 10);
    if (s.off > slack) { const any = this.#snap(pos, 0, this.length); if (any.off < 20) s = any; }
    if (s.off > slack) return { say: null, offRoute: ++this.offCount >= 4 };
    this.offCount = 0;
    this.along = s.along;
    const n = this.next();
    if (!n) return { say: null, offRoute: false };
    if (isArrival(n.type) && n.distance < 25) { this.arrived = true; return { say: 'You have arrived', offRoute: false }; }
    if (n.type === ROUNDABOUT_EXIT) return { say: null, offRoute: false }; // the entry already named the exit
    const lateAt = Math.max(45, speed * 6), earlyAt = Math.max(250, speed * 22);
    if (n.distance <= lateAt && n.turn.said < 2) { n.turn.said = 2; return { say: n.turn.late, offRoute: false }; }
    if (n.distance <= earlyAt && n.distance > lateAt * 1.6 && n.turn.said < 1) {
      n.turn.said = 1;
      return { say: `In ${spokenDistance(n.distance)}, ${n.turn.early[0].toLowerCase()}${n.turn.early.slice(1)}`, offRoute: false };
    }
    return { say: null, offRoute: false };
  }

  /** The turn ahead. `extra` is how far the car has probably moved since the last fix. */
  next(extra = 0) {
    const at = this.along + extra, turn = this.turns.find(t => t.at > at + 1) || this.turns.at(-1);
    return turn && { turn, type: turn.type, icon: turn.icon, street: turn.street, text: turn.text, distance: Math.max(0, turn.at - at) };
  }

  /**
   * The route ahead as seen from the car: {x: metres right, z: metres forward}, starting `near` metres ahead.
   * Uses the road's own direction rather than the phone compass, which is unreliable inside a car.
   */
  ahead(extra, near, far) {
    const at = this.along + extra, here = this.#at(at), ref = this.#flat(this.#at(at + 12), here);
    const l = Math.hypot(ref.x, ref.y) || 1, fx = ref.x / l, fy = ref.y / l, out = [];
    for (let d = near; d <= far && at + d <= this.length; d += 2) {
      const p = this.#flat(this.#at(at + d), here);
      out.push({ x: p.x * fy - p.y * fx, z: p.x * fx + p.y * fy });
    }
    return out;
  }
  /** Position and direction on the route, for the map. */
  here() {
    const p = this.#at(this.along), v = this.#flat(this.#at(this.along + 10), p);
    return { lat: p.lat, lon: p.lon, heading: v.x || v.y ? (Math.atan2(v.x, v.y) / RAD + 360) % 360 : null };
  }
  /** Overall change of direction at a turn in degrees: -90 is left, 90 right. A roundabout counts up to its exit. */
  angle(turn) {
    const i = this.turns.indexOf(turn), exit = this.turns[i + 1];
    const end = turn.type === ROUNDABOUT && exit?.type === ROUNDABOUT_EXIT ? exit.at : turn.at;
    const bearing = d => { const a = this.#at(d), v = this.#flat(this.#at(d + 14), a); return Math.atan2(v.x, v.y) / RAD; };
    return (bearing(end + 1) - bearing(turn.at - 15) + 540) % 360 - 180;
  }
  #at(d) {
    d = Math.max(0, Math.min(this.length, d));
    let i = this.pts.findIndex(p => p.d >= d);
    if (i < 1) return this.pts[0];
    const a = this.pts[i - 1], b = this.pts[i], t = b.d > a.d ? (d - a.d) / (b.d - a.d) : 0;
    return { lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) };
  }
}

export function distance(a, b) {
  return Math.hypot((b.lon - a.lon) * M * Math.cos((a.lat + b.lat) / 2 * RAD), (b.lat - a.lat) * M);
}
const rounded = m => m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50;
export const shownDistance = m => m >= 950 ? `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km` : m < 15 ? 'Now' : `${rounded(m)} m`;
export const spokenDistance = m => m >= 950 ? `${(m / 1000).toFixed(1).replace('.0', '')} kilometre${Math.abs(m - 1000) < 50 ? '' : 's'}` : `${rounded(m)} metres`;

/** Ground point to picture position, for a level camera `height` metres up. */
export function project({ x, z }, { width, height, horizon = 0.5, fov = 65, up = 1.3 }) {
  const f = width / 2 / Math.tan(fov / 2 * RAD);
  return { x: width / 2 + f * x / z, y: height * horizon + f * up / z, scale: f / z };
}
