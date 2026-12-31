// Moving map beside the camera view: heading up, like a car navigator. MapLibre draws it; it is loaded only when needed.
import { linkedKey } from './directions.js';

const line = pts => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: (pts || []).map(p => [p.lon, p.lat]) } });
const zoomFor = kmh => kmh > 85 ? 14.8 : kmh > 60 ? 15.6 : kmh > 30 ? 16.3 : 17;

export class RouteMap {
  /** @param onProblem called with a message when the map cannot load, and with null once it has */
  constructor(box, style, onProblem) { Object.assign(this, { box, style, onProblem, route: null, heading: 0, loaded: false }); }

  setRoute(pts) {
    this.route = pts;
    if (this.loaded) this.map.getSource('route').setData(line(pts));
  }

  /** @param pos {lat, lon, heading (degrees or null), kmh, turnIn (metres to the next turn or null)} */
  async moveTo(pos) {
    if (pos.heading != null) this.heading = pos.heading;
    this.pos = pos;
    if (!this.map) { if (Date.now() < this.retryAt) return; this.opening ??= this.#open().catch(e => { this.opening = null; this.onProblem(`Map: ${e.message}`); }); return; }
    this.marker.setLngLat([pos.lon, pos.lat]).setRotation(this.heading);
    const zoom = pos.turnIn != null && pos.turnIn < 250 ? 17 : zoomFor(pos.kmh || 0);
    // One second matches the usual gap between GPS fixes, so the map glides instead of jumping.
    this.map.easeTo({ center: [pos.lon, pos.lat], bearing: this.heading, zoom, pitch: 45, duration: 1000, easing: t => t, essential: true,
      padding: { top: this.box.clientHeight * 0.35, bottom: 0, left: 0, right: 0 } });
  }

  async #open() {
    if (!document.getElementById('mapCss')) {
      const css = Object.assign(document.createElement('link'), { id: 'mapCss', rel: 'stylesheet', href: 'vendor/maplibre-gl.css' });
      document.head.append(css);
    }
    const lib = await import('./vendor/maplibre-gl.mjs');
    if (this.closed) return;
    lib.setWorkerUrl(new URL('vendor/maplibre-gl-worker.mjs', document.baseURI).href);
    const key = linkedKey(), url = new URL(this.style);
    if (key) url.searchParams.set('api_key', key);
    const { lon, lat } = this.pos;
    this.map = new lib.Map({ container: this.box, style: url.href, center: [lon, lat], zoom: 16, bearing: this.heading, pitch: 45,
      interactive: false, attributionControl: false, pixelRatio: Math.min(devicePixelRatio, 2), maxTileCacheSize: 60 });
    this.map.addControl(new lib.AttributionControl({ compact: false })); // credits come with the map data
    const arrow = document.createElement('div');
    arrow.className = 'me';
    arrow.innerHTML = '<svg viewBox="0 0 40 40"><path d="M20 3 34 35 20 28 6 35z" fill="#3ea6ff" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>';
    this.marker = new lib.Marker({ element: arrow, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([lon, lat]).addTo(this.map);
    this.map.on('error', ({ error }) => {
      if (this.loaded) return; // a missing tile while driving is not worth a warning
      const refused = error?.status === 401 || error?.status === 403;
      this.onProblem(refused ? 'Map: Stadia Maps refused the key' : 'Map could not load. Check your signal');
      if (styled) return; // it keeps loading the missing pieces itself
      this.map?.remove(); this.map = this.opening = null;
      this.retryAt = refused ? Infinity : Date.now() + 8000;
    });
    let styled = false;
    this.map.on('style.load', () => { styled = true; });
    this.map.on('load', () => {
      if (!this.map) return;
      this.map.addSource('route', { type: 'geojson', data: line(this.route) });
      const labels = this.map.getStyle().layers.find(l => l.type === 'symbol')?.id; // street names stay above the route
      const look = { type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' } };
      this.map.addLayer({ ...look, id: 'route-edge', paint: { 'line-color': '#0b5d3b', 'line-width': 13 } }, labels);
      this.map.addLayer({ ...look, id: 'route', paint: { 'line-color': '#28c882', 'line-width': 8 } }, labels);
      this.loaded = true;
      this.onProblem(null);
    });
  }

  close() { this.closed = true; this.map?.remove(); this.map = null; }
}
