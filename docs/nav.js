/** Google Maps link that opens the app with driving navigation to `place` (address, name or "lat,lng"). */
export function mapsUrl(place) {
  const q = new URLSearchParams({ api: '1', travelmode: 'driving' });
  const destination = place.trim();
  if (destination) { q.set('destination', destination); q.set('dir_action', 'navigate'); }
  return `https://www.google.com/maps/dir/?${q}`;
}
