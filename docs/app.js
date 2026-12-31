import { SignTracker, SpeedMonitor, isLimit } from './tracker.js';
import { ClipRecorder, listClips, getVideo, deleteClip, setKept, LEAD_MS } from './clips.js';
import { mapsUrl } from './nav.js';
import { Guide, project, shownDistance } from './guide.js';
import { findPlaces, findRoute, config, linkedKey, linkKey, unlinkKey } from './directions.js';
import { RouteMap } from './map.js';

const $ = id => document.getElementById(id);
const LABEL = { stop: 'Stop sign', giveway: 'Give way', noentry: 'No entry' };
const SPOKEN = { stop: 'Stop sign ahead', giveway: 'Give way ahead', noentry: 'Warning. No entry' };
const LIMIT_OLD_MS = 10 * 60000;

// ---- settings ----
const defaults = { tolerance: 4, storage: 2, record: true, audio: false, home: '', work: '', directions: 'google', arrow: true, horizon: 50, showMap: true };
let saved = {};
try { saved = JSON.parse(localStorage.settings || '{}'); } catch { /* ignore a damaged value */ }
const settings = { ...defaults, ...saved };
for (const key of Object.keys(defaults)) {
  const el = $(key), box = el.type === 'checkbox';
  el[box ? 'checked' : 'value'] = settings[key];
  el.addEventListener('change', () => {
    if (box) settings[key] = el.checked;
    else if (el.type === 'text' || el.type === 'select-one') settings[key] = el.value.trim();
    else if (el.checkValidity() && el.value !== '') settings[key] = Number(el.value);
    else el.value = settings[key];
    localStorage.settings = JSON.stringify(settings);
  });
}

// ---- the driver's own Stadia Maps key ----
function setDirections(value) {
  $('directions').value = value;
  $('directions').dispatchEvent(new Event('change'));
}
function showLink(message = '') {
  const on = !!linkedKey();
  $('linkState').textContent = on ? '· linked ✓' : '· not linked';
  $('linkForm').hidden = on;
  $('unlinkKey').hidden = !on;
  $('linkMessage').textContent = message;
}
$('linkKey').onclick = async () => {
  const key = $('stadiaKey').value.trim();
  if (!key) return $('stadiaKey').focus();
  $('linkKey').disabled = true;
  $('linkMessage').textContent = 'Testing the key…';
  try {
    await linkKey(key);
    $('stadiaKey').value = '';
    setDirections('signsense');
    showLink('It works. Directions are now set to SignSense.');
  } catch (e) { $('linkMessage').textContent = e.message; }
  $('linkKey').disabled = false;
};
$('unlinkKey').onclick = () => {
  if (!confirm('Remove your Stadia Maps key from this phone?')) return;
  unlinkKey(); setDirections('google');
  showLink('Key removed. Directions are set to Google Maps.');
};
showLink();

// ---- speech ----
function say(text, urgent = false) {
  if (!('speechSynthesis' in window)) return;
  const cut = urgent && turnSpeech;
  if (urgent) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-NZ';
  speechSynthesis.speak(u);
  if (cut) sayTurn(cut); // an urgent sign may interrupt a direction, not swallow it
}
let turnSpeech = null; // a direction probably still being spoken
function sayTurn(text) {
  turnSpeech = text;
  say(text);
  setTimeout(() => { if (turnSpeech === text) turnSpeech = null; }, 1500 + text.length * 70);
}
let alertTimer;
function showAlert(text) {
  $('alert').textContent = text;
  $('alert').classList.add('on');
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => $('alert').classList.remove('on'), 4000);
}

// ---- drive session ----
let run = null; // everything belonging to the current drive
let guide = null; // directions being followed; survives a camera restart
let busy = false; // starting or stopping right now

async function openCamera() {
  const video = { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  return navigator.mediaDevices.getUserMedia({ video, audio: settings.record && settings.audio });
}

function cameraMessage(e) {
  if (e.name === 'NotAllowedError') return 'Camera access is blocked. Allow the camera for this site in the browser settings, then press Start again.';
  if (e.name === 'NotFoundError') return 'No camera was found on this device.';
  if (e.name === 'NotReadableError') return 'Another app is using the camera. Close it, then press Start again.';
  return `Could not start: ${e.message}`;
}

/** @param carry speed limit to keep when the camera restarts in the middle of a drive */
async function start(carry) {
  if (run || busy) return;
  $('setupError').textContent = '';
  if (!navigator.mediaDevices?.getUserMedia) {
    $('setupError').textContent = 'The camera needs a secure address. Open this page with https://';
    return;
  }
  $('start').disabled = busy = true;
  const r = { tracker: new SignTracker(), speed: new SpeedMonitor({ tolerance: settings.tolerance }),
    kmh: null, limitAt: 0, lastResult: performance.now(), busy: false, frameMs: 0, notes: {} };
  try {
    say('SignSense started'); // must come from the tap, or browsers keep speech muted
    const shared = innerWidth * innerHeight < screen.width * screen.height * 0.65; // split screen: leave the other app alone
    if (!shared) document.documentElement.requestFullscreen?.().catch(() => {});
    r.stream = await openCamera();
    run = r;
    $('video').srcObject = r.stream;
    $('drive').hidden = false; $('setup').hidden = $('library').hidden = true;
    await $('video').play();
    r.worker = new Worker('worker.js', { type: 'module' });
    r.worker.onmessage = onWorker;
    r.worker.onerror = e => { r.notes.detector = `Sign detection failed: ${e.message || 'could not load'}`; };
    r.stream.getVideoTracks()[0].onended = () => { r.notes.camera = 'Camera stopped. Press Stop, then Start'; };
    if (settings.record) startRecording(r);
    r.geo = navigator.geolocation?.watchPosition(onPosition, () => { r.kmh = null; r.notes.gps = 'No GPS speed'; },
      { enableHighAccuracy: true, maximumAge: 1000 });
    keepAwake();
    navigator.storage?.persist?.();
    r.pump = setInterval(sendFrame, 60);
    r.watch = setInterval(tick, 500);
    updateMap();
    setLimit(carry?.limit ?? null);
    if (carry) r.limitAt = carry.limitAt;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) r.notes.voice = 'Tap the screen to turn on voice';
    tick();
  } catch (e) {
    run = r; await stop();
    $('setupError').textContent = cameraMessage(e);
  }
  $('start').disabled = busy = false;
}

function startRecording(r) {
  try {
    r.recorder = new ClipRecorder(r.stream, { maxBytes: settings.storage * 1e9,
      onSaved: () => { delete r.notes.rec; },
      onError: e => { r.notes.rec = `Not recording: ${e.message}`; } });
    r.recorder.start();
  } catch (e) { r.recorder = null; r.notes.rec = `Not recording: ${e.message}`; }
}

async function stop() {
  const r = run;
  if (!r) return;
  run = null;
  clearInterval(r.pump); clearInterval(r.watch);
  if (r.geo !== undefined) navigator.geolocation.clearWatch(r.geo);
  r.worker?.terminate();
  closeMap();
  await r.recorder?.stop().catch(() => {});
  r.stream?.getTracks().forEach(t => t.stop());
  r.lock?.release().catch(() => {});
  $('video').srcObject = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('drive').hidden = true; $('setup').hidden = $('library').hidden = false;
  showClips();
}

async function keepAwake() {
  const r = run;
  if (!r) return;
  try { r.lock = await navigator.wakeLock.request('screen'); delete r.notes.wake; }
  catch { r.notes.wake = 'Turn off screen timeout: the screen may sleep'; }
}

async function sendFrame() {
  const r = run, v = $('video');
  if (!r || r.busy || document.hidden || v.readyState < 2) return;
  r.busy = true;
  try {
    // Skip the bottom fifth (bonnet and road): signs are not there.
    const frame = await createImageBitmap(v, 0, 0, v.videoWidth, Math.round(v.videoHeight * 0.8));
    if (run !== r) return frame.close();
    r.worker.postMessage({ frame, at: performance.now() }, [frame]);
  } catch { r.busy = false; }
}

function onWorker({ data }) {
  const r = run;
  if (!r || data.type === 'ready') return;
  r.busy = false;
  if (data.type === 'error') { r.notes.detector = `Sign detection failed: ${data.message}`; return; }
  delete r.notes.detector;
  r.lastResult = performance.now();
  r.frameMs = data.ms;
  draw(data.hits);
  for (const cls of r.tracker.update(data.hits, data.at)) announce(cls);
  // A repeat of the current limit is not announced again but does refresh its age.
  if (r.speed.limit !== null && data.hits.some(h => h.cls === String(r.speed.limit))) r.limitAt = performance.now();
}

function announce(cls) {
  if (isLimit(cls)) {
    const limit = Number(cls);
    if (limit !== run.speed.limit) { say(`Speed limit ${limit}`); showAlert(`Speed limit ${limit}`); }
    setLimit(limit);
    run.last = { text: `Speed limit ${limit}`, at: Date.now() };
  } else { say(SPOKEN[cls], true); showAlert(LABEL[cls]); run.last = { text: LABEL[cls], at: Date.now() }; }
}

function setLimit(limit) {
  if (!run) return;
  if (limit !== run.speed.limit) run.speed.setLimit(limit);
  run.limitAt = performance.now();
  $('limit').classList.toggle('empty', limit === null);
  $('limit').firstElementChild.textContent = limit ?? '–';
}

function onPosition({ coords }) {
  const r = run;
  if (!r) return;
  delete r.notes.gps;
  r.kmh = coords.speed === null ? null : coords.speed * 3.6;
  r.kmhAt = performance.now();
  followRoute(coords);
}

function tick() {
  const r = run;
  if (!r) return;
  const now = performance.now();
  if (r.kmh !== null && now - r.kmhAt > 5000) r.kmh = null; // never show a stale speed
  $('speed').firstElementChild.textContent = r.kmh === null ? '–' : Math.round(r.kmh);
  const old = now - r.limitAt > LIMIT_OLD_MS;
  $('limit').classList.toggle('old', r.speed.limit !== null && old);
  $('speed').classList.toggle('over', !old && r.speed.isOver(r.kmh));
  // After ten minutes without seeing the sign again, the limit may no longer apply.
  if (!old && r.speed.update(r.kmh, now)) { say(`Slow down. The limit is ${r.speed.limit}`, true); showAlert('Over the limit'); }
  if (!r.notes.detector && now - r.lastResult > 4000) r.notes.stalled = 'Sign detection is not running';
  else delete r.notes.stalled;
  showTurn();
  const v = $('video');
  if (v.videoWidth && v.videoWidth < v.videoHeight) r.notes.turn = 'Turn the phone sideways'; else delete r.notes.turn;
  const notes = Object.values(r.notes), bad = r.notes.detector || r.notes.stalled || r.notes.camera || r.notes.rec;
  $('status').textContent = notes.join(' · ') ||
    `${r.recorder ? 'Recording · ' : ''}Watching for signs${r.frameMs ? ` (${Math.round(r.frameMs)} ms)` : ''}`;
  $('status').classList.toggle('bad', !!bad);
}

function draw(hits) {
  const c = $('overlay'), v = $('video'), d = devicePixelRatio;
  c.width = c.clientWidth * d; c.height = c.clientHeight * d;
  const s = Math.max(c.width / v.videoWidth, c.height / v.videoHeight); // matches object-fit: cover
  const ox = (c.width - v.videoWidth * s) / 2, oy = (c.height - v.videoHeight * s) / 2;
  const g = c.getContext('2d');
  if (guide && settings.arrow) drawTurn(g, v, s, ox, oy);
  g.lineWidth = 4 * d; g.strokeStyle = g.fillStyle = '#ffd23f'; g.font = `700 ${20 * d}px system-ui`;
  for (const h of hits) {
    g.strokeRect(ox + h.x * s, oy + h.y * s, h.w * s, h.h * s);
    g.fillText(LABEL[h.cls] || h.cls, ox + h.x * s, oy + h.y * s - 8 * d);
  }
}

// ---- directions over the camera view ----
/** Metres the car has probably moved since the last GPS fix. */
const movedSince = r => r.kmh ? r.kmh / 3.6 * Math.min(2, (performance.now() - r.kmhAt) / 1000) : 0;

function drawTurn(g, v, s, ox, oy) {
  const c = g.canvas, r = run, extra = movedSince(r), n = guide.next(extra);
  // Only close to a turn, and only with a good GPS fix: a wrong arrow is worse than none.
  if (guide.offCount || guide.arrived || !n || n.icon === '⚑' || n.distance > 120 || !(r.accuracy <= 15)) return;
  const view = { width: v.videoWidth, height: v.videoHeight, horizon: settings.horizon / 100 };
  const place = p => { const q = project(p, view); return [ox + q.x * s, oy + q.y * s, q.scale * s]; };
  // A path on the road up to the junction...
  const path = guide.ahead(extra, 6, n.distance).filter(p => p.z > 5);
  if (path.length > 2) {
    g.beginPath();
    for (const p of path) g.lineTo(...place({ x: p.x + 0.9, z: p.z }).slice(0, 2));
    for (const p of path.reverse()) g.lineTo(...place({ x: p.x - 0.9, z: p.z }).slice(0, 2));
    g.closePath();
    g.fillStyle = 'rgba(40, 200, 130, .55)'; g.fill();
  }
  // ...and an upright arrow standing at it, never too small to read.
  const at = guide.ahead(extra, Math.max(8, n.distance), Math.max(8, n.distance) + 1)[0];
  if (!at || at.z < 5) return;
  const [x, ground, metre] = place(at), size = Math.min(c.height * 0.22, Math.max(34 * devicePixelRatio, metre * 1.6));
  g.save();
  g.translate(Math.max(size * 1.2, Math.min(c.width - size * 1.2, x)), ground - size * 1.3);
  g.beginPath(); g.arc(0, 0, size, 0, 7); g.fillStyle = '#0b5d3b'; g.fill();
  g.lineWidth = size * 0.09; g.strokeStyle = '#fff'; g.stroke();
  g.rotate(guide.angle(n.turn) * Math.PI / 180);
  g.beginPath();
  for (const [a, b] of [[0, -.72], [.5, -.12], [.18, -.12], [.18, .66], [-.18, .66], [-.18, -.12], [-.5, -.12]]) g.lineTo(a * size, b * size);
  g.closePath(); g.fillStyle = '#fff'; g.fill();
  g.restore();
}

function showTurn() {
  const n = guide && !guide.arrived && guide.next(movedSince(run));
  $('turn').hidden = !n;
  if (!n) return;
  $('turnIcon').textContent = run.rerouting ? '…' : n.icon;
  $('turnDistance').textContent = run.rerouting ? 'New route' : shownDistance(n.distance);
  $('turnText').textContent = run.rerouting ? 'Finding a new way' : n.text;
}

// ---- map ----
let routeMap = null, mapOpening = false;
const tooSmall = matchMedia('(max-width: 640px) and (max-height: 480px)'); // half a screen beside another app: camera only
tooSmall.onchange = () => updateMap();
function closeMap() { routeMap?.close(); routeMap = null; }
/** Shows the map when there is something to show, and moves it to a new GPS position if given. */
async function updateMap(c) {
  const r = run, can = !!r && !tooSmall.matches && !!(guide || linkedKey()), on = can && settings.showMap;
  $('drive').classList.toggle('split', on);
  $('mapToggle').hidden = !can;
  if (!on) { closeMap(); if (r) delete r.notes.map; return; }
  if (c) r.coords = c;
  if (!routeMap) {
    if (mapOpening) return;
    mapOpening = true;
    const style = await config().then(s => s.map, () => null);
    mapOpening = false;
    if (run !== r || !style || !settings.showMap || tooSmall.matches) return;
    $('mapNote').textContent = r.coords ? 'Loading map…' : 'Waiting for GPS…';
    routeMap = new RouteMap($('map'), style, problem => {
      if (problem) { r.notes.map = problem; $('mapNote').textContent = problem; } else { delete r.notes.map; $('mapNote').textContent = ''; }
    });
  }
  const line = guide?.pts || null;
  if (routeMap.route !== line) routeMap.setRoute(line);
  const at = r.coords;
  if (!at) return;
  const onRoute = guide && !guide.offCount && guide.here();
  routeMap.moveTo({ ...(onRoute || { lat: at.latitude, lon: at.longitude, heading: at.speed > 1.5 ? at.heading : null }),
    kmh: r.kmh, turnIn: guide?.next()?.distance ?? null });
}

async function followRoute(c) {
  const r = run;
  r.accuracy = c.accuracy;
  if (!guide) return updateMap(c);
  const { say: words, offRoute } = guide.update({ lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, speed: c.speed });
  if (words) sayTurn(words);
  if (guide.arrived) { showAlert('You have arrived'); guide = null; }
  showTurn();
  updateMap(c);
  if (!offRoute || r.rerouting || performance.now() < (r.rerouteAfter || 0)) return;
  r.rerouting = true;
  const old = guide;
  try {
    const trip = await findRoute({ lat: c.latitude, lon: c.longitude, heading: c.speed > 3 ? c.heading : null }, old.destination);
    if (run === r && guide === old) { guide = new Guide(trip, old.destination); sayTurn(`New route. ${guide.first}`); updateMap(); delete r.notes.route; }
  } catch (e) { r.notes.route = e.message; }
  r.rerouting = false;
  r.rerouteAfter = performance.now() + 20000; // go easy on the service
}

// ---- page visibility: phones stop the camera when the page is hidden ----
document.addEventListener('visibilitychange', async () => {
  const r = run;
  if (!r) return;
  if (document.hidden) { say('Sign detection paused'); return; }
  r.lastResult = performance.now();
  keepAwake();
  const v = $('video'), track = r.stream.getVideoTracks()[0], before = v.currentTime;
  v.play().catch(() => {});
  await new Promise(f => setTimeout(f, 1500)); // give the camera a moment to resume by itself
  if (run !== r || document.hidden || busy) return;
  if (track.readyState === 'live' && !track.muted && v.currentTime > before) return;
  const { limitAt, speed: { limit } } = r;
  await stop();
  start({ limit, limitAt });
});
document.addEventListener('pointerdown', () => {
  if (run?.notes.voice) { delete run.notes.voice; say('Voice on'); }
});

// ---- Google Maps ----
// Remember that a drive is starting, so watching begins on return, even if the phone closed this page meanwhile.
const PENDING_MS = 15 * 60000;
function navigate(place) {
  if (settings.directions === 'signsense') return choosePlace(place);
  sessionStorage.startOnReturn = Date.now();
  window.open(mapsUrl(place), '_blank', 'noopener');
}
const position = () => new Promise((res, rej) => {
  if (!navigator.geolocation) return rej(Error('This browser cannot give a location.'));
  navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude }),
    () => rej(Error('Your location is needed for directions. Allow location for this site and try again.')),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
});
/** Search, let the driver confirm which place is meant, then route there and start. */
async function choosePlace(text) {
  const fail = e => { $('setupError').textContent = e.message; $('places').replaceChildren(); $('go').disabled = false; };
  $('setupError').textContent = '';
  $('places').textContent = 'Searching…';
  $('go').disabled = true;
  try {
    const places = await findPlaces(text, await position());
    $('go').disabled = false;
    if (!places.length) throw Error(`Nothing found for “${text}”. Try adding the town.`);
    $('places').replaceChildren(...places.map(p => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.textContent = p.name;
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Finding the way…';
        try {
          guide = new Guide(await findRoute(await position(), p), p);
          $('places').replaceChildren();
          await start();
          if (run) { sayTurn(guide.first); showTurn(); } else guide = null;
        } catch (e) { guide = null; fail(e); }
      };
      li.append(b);
      return li;
    }));
    $('places').querySelector('button').focus();
  } catch (e) { fail(e); }
}
function startIfReturning() {
  const at = Number(sessionStorage.startOnReturn);
  if (document.hidden || !at) return;
  delete sessionStorage.startOnReturn;
  if (Date.now() - at < PENDING_MS) start();
}
function shortcut(key) {
  if (settings[key]) return navigate(settings[key]);
  $('settings').open = true;
  $(key).focus();
}
$('navForm').onsubmit = e => {
  e.preventDefault();
  if ($('destination').value.trim()) navigate($('destination').value);
  else $('destination').focus();
};
$('goHome').onclick = () => shortcut('home');
$('goWork').onclick = () => shortcut('work');
document.addEventListener('visibilitychange', startIfReturning);

// ---- recordings ----
async function showClips() {
  const ul = $('clips');
  let clips;
  try { clips = await listClips(); } catch (e) { ul.textContent = `Recordings are unavailable: ${e.message}`; return; }
  ul.replaceChildren(...clips.map(c => {
    const li = document.createElement('li'), name = document.createElement('span');
    name.textContent = `${new Date(c.id).toLocaleString('en-NZ')} · ${Math.round(c.ms / 1000)} s · ${(c.size / 1e6).toFixed(1)} MB${c.kept ? ' · kept' : ''}`;
    const button = (text, fn) => { const b = document.createElement('button'); b.textContent = text; b.onclick = fn; return b; };
    const marks = (c.marks || []).map(m => {
      const about = document.createElement('small');
      about.textContent = `Mistake at ${m.second} s · limit shown ${m.limit ?? 'none'}${m.last ? ` · last sign read: ${m.last}, ${m.lastAgo} s before` : ''}`;
      name.append(about);
      return button('Show mistake', () => play(c, Math.max(0, m.second - LEAD_MS / 1000)));
    });
    li.append(name, ...marks,
      button('Play', () => play(c)),
      button('Save', () => download(c)),
      button(c.kept ? 'Unkeep' : 'Keep', async () => { await setKept(c, !c.kept); showClips(); }),
      button('Delete', async () => { if (confirm('Delete this recording?')) { await deleteClip(c.id); showClips(); } }));
    return li;
  }));
  if (!clips.length) ul.textContent = 'No recordings yet.';
}
async function play(c, second = 0) {
  const d = $('player'), v = d.querySelector('video'), url = URL.createObjectURL(await getVideo(c.id));
  v.src = url; d.showModal();
  if (second) v.addEventListener('loadedmetadata', () => { v.currentTime = second; }, { once: true });
  v.play().catch(() => {});
  d.onclose = () => { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); };
}
async function download(c) {
  const a = document.createElement('a'), url = URL.createObjectURL(await getVideo(c.id));
  a.href = url;
  // The marked moments go in the name, so they are not lost once the clip leaves the phone.
  const marks = (c.marks || []).map(m => `-mistake-${m.second}s-showed-${m.limit ?? 'none'}`).slice(0, 4).join('');
  a.download = `drive-${new Date(c.id).toISOString().slice(0, 19).replace(/:/g, '-')}${marks}.${c.type.includes('mp4') ? 'mp4' : 'webm'}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$('start').onclick = () => start();
$('stop').onclick = () => { guide = null; stop(); };
$('mapToggle').onclick = () => {
  $('showMap').checked = !settings.showMap;
  $('showMap').dispatchEvent(new Event('change'));
  updateMap();
};
$('keep').onclick = () => run?.recorder?.keepCurrent().then(() => showAlert('Clip kept'), e => showAlert(e.message));
$('mistake').onclick = async () => {
  const r = run;
  if (!r || Date.now() - (r.markedAt || 0) < 2000) return; // a double tap is one mistake
  if (!r.recorder || r.notes.rec) return showAlert('Not recording, so nothing was marked');
  r.markedAt = Date.now();
  const last = r.last && { last: r.last.text, lastAgo: Math.round((r.markedAt - r.last.at) / 1000) };
  try { await r.recorder.markMistake({ limit: r.speed.limit, ...last }); showAlert('Mistake marked'); } catch (e) { showAlert(e.message); }
};
$('limit').onclick = () => setLimit(null);
$('player').querySelector('button').onclick = () => $('player').close();
showClips();
startIfReturning();
navigator.serviceWorker?.register('sw.js').catch(() => {});
