// Address search and routing. Addresses of the services live in services.json so they can be changed.
let services;

// The driver's own Stadia Maps key, if they linked one. Kept only in this browser and sent only to the services below.
export const linkedKey = () => localStorage.stadiaKey || '';
export const unlinkKey = () => { delete localStorage.stadiaKey; };
const withKey = (url, key = linkedKey()) => {
  const u = new URL(url);
  if (key) u.searchParams.set('api_key', key);
  return u;
};
/** Try the key with one small search, and keep it only if it is accepted. */
export async function linkKey(key) {
  const c = await config();
  await ask(withKey(`${c.search}?${new URLSearchParams({ text: 'Wellington', size: 1, 'boundary.country': c.country })}`, key), {}, true);
  localStorage.stadiaKey = key;
}

export const config = async () => services ??= await (await fetch('services.json')).json();

async function ask(url, options, hasKey = !!linkedKey()) {
  let r;
  try { r = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) }); }
  catch { throw Error('Could not reach the directions service. Check your signal.'); }
  if (r.status === 401 || r.status === 403) throw Error(hasKey ? 'Stadia Maps did not accept this key. Copy it again, or create a new one.'
    : 'SignSense directions are not linked yet. Add your Stadia Maps key under Settings.');
  if (r.status === 429) throw Error('The directions service is busy or its monthly limit is used up. Try Google Maps.');
  if (!r.ok) throw Error(r.status === 400 ? 'No driving route was found to that place.' : `The directions service failed (${r.status}).`);
  return r.json();
}

/** @returns {Promise<{name: string, lat: number, lon: number}[]>} best matches first */
export async function findPlaces(text, near) {
  const c = await config();
  const q = new URLSearchParams({ text, size: 5, 'boundary.country': c.country });
  if (near) { q.set('focus.point.lat', near.lat); q.set('focus.point.lon', near.lon); }
  return (await ask(withKey(`${c.search}?${q}`))).features.map(f => ({
    name: f.properties.label, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }));
}

/** @param from {lat, lon, heading?} heading in degrees avoids routes that begin with a U-turn */
export async function findRoute(from, to) {
  const c = await config();
  const start = { lat: from.lat, lon: from.lon };
  if (from.heading != null) Object.assign(start, { heading: Math.round(from.heading), heading_tolerance: 60 });
  const body = { locations: [start, { lat: to.lat, lon: to.lon }], costing: 'auto', units: 'kilometers', language: 'en-GB' };
  return (await ask(withKey(c.route), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).trip;
}
