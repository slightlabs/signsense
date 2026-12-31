import { SignTracker, SpeedMonitor, isLimit } from './tracker.js';
import { ClipRecorder, listClips, getVideo, deleteClip, setKept } from './clips.js';
import { mapsUrl } from './nav.js';

const $ = id => document.getElementById(id);
const LABEL = { stop: 'Stop sign', giveway: 'Give way', noentry: 'No entry' };
const SPOKEN = { stop: 'Stop sign ahead', giveway: 'Give way ahead', noentry: 'Warning. No entry' };
const LIMIT_OLD_MS = 10 * 60000;

// ---- settings ----
const defaults = { tolerance: 4, storage: 2, record: true, audio: false, home: '', work: '' };
let saved = {};
try { saved = JSON.parse(localStorage.settings || '{}'); } catch { /* ignore a damaged value */ }
const settings = { ...defaults, ...saved };
for (const key of Object.keys(defaults)) {
  const el = $(key), box = el.type === 'checkbox';
  el[box ? 'checked' : 'value'] = settings[key];
  el.addEventListener('change', () => {
    if (box) settings[key] = el.checked;
    else if (el.type === 'text') settings[key] = el.value.trim();
    else if (el.checkValidity() && el.value !== '') settings[key] = Number(el.value);
    else el.value = settings[key];
    localStorage.settings = JSON.stringify(settings);
  });
}

// ---- speech ----
function say(text, urgent = false) {
  if (!('speechSynthesis' in window)) return;
  if (urgent) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-NZ';
  speechSynthesis.speak(u);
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
    document.documentElement.requestFullscreen?.().catch(() => {});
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
  drawBoxes(data.hits);
  for (const cls of r.tracker.update(data.hits, data.at)) announce(cls);
  // A repeat of the current limit is not announced again but does refresh its age.
  if (r.speed.limit !== null && data.hits.some(h => h.cls === String(r.speed.limit))) r.limitAt = performance.now();
}

function announce(cls) {
  if (isLimit(cls)) {
    const limit = Number(cls);
    if (limit !== run.speed.limit) { say(`Speed limit ${limit}`); showAlert(`Speed limit ${limit}`); }
    setLimit(limit);
  } else { say(SPOKEN[cls], true); showAlert(LABEL[cls]); }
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
  const v = $('video');
  if (v.videoWidth && v.videoWidth < v.videoHeight) r.notes.turn = 'Turn the phone sideways'; else delete r.notes.turn;
  const notes = Object.values(r.notes), bad = r.notes.detector || r.notes.stalled || r.notes.camera || r.notes.rec;
  $('status').textContent = notes.join(' · ') ||
    `${r.recorder ? 'Recording · ' : ''}Watching for signs${r.frameMs ? ` (${Math.round(r.frameMs)} ms)` : ''}`;
  $('status').classList.toggle('bad', !!bad);
}

function drawBoxes(hits) {
  const c = $('overlay'), v = $('video'), d = devicePixelRatio;
  c.width = c.clientWidth * d; c.height = c.clientHeight * d;
  const s = Math.max(c.width / v.videoWidth, c.height / v.videoHeight); // matches object-fit: cover
  const ox = (c.width - v.videoWidth * s) / 2, oy = (c.height - v.videoHeight * s) / 2;
  const g = c.getContext('2d');
  g.lineWidth = 4 * d; g.strokeStyle = g.fillStyle = '#ffd23f'; g.font = `700 ${20 * d}px system-ui`;
  for (const h of hits) {
    g.strokeRect(ox + h.x * s, oy + h.y * s, h.w * s, h.h * s);
    g.fillText(LABEL[h.cls] || h.cls, ox + h.x * s, oy + h.y * s - 8 * d);
  }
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
  sessionStorage.startOnReturn = Date.now();
  window.open(mapsUrl(place), '_blank', 'noopener');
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
    li.append(name,
      button('Play', () => play(c)),
      button('Save', () => download(c)),
      button(c.kept ? 'Unkeep' : 'Keep', async () => { await setKept(c, !c.kept); showClips(); }),
      button('Delete', async () => { if (confirm('Delete this recording?')) { await deleteClip(c.id); showClips(); } }));
    return li;
  }));
  if (!clips.length) ul.textContent = 'No recordings yet.';
}
async function play(c) {
  const d = $('player'), v = d.querySelector('video'), url = URL.createObjectURL(await getVideo(c.id));
  v.src = url; d.showModal(); v.play().catch(() => {});
  d.onclose = () => { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); };
}
async function download(c) {
  const a = document.createElement('a'), url = URL.createObjectURL(await getVideo(c.id));
  a.href = url;
  a.download = `drive-${new Date(c.id).toISOString().slice(0, 19).replace(/:/g, '-')}.${c.type.includes('mp4') ? 'mp4' : 'webm'}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$('start').onclick = () => start();
$('stop').onclick = stop;
$('keep').onclick = () => run?.recorder?.keepCurrent().then(() => showAlert('Clip kept'), e => showAlert(e.message));
$('limit').onclick = () => setLimit(null);
$('player').querySelector('button').onclick = () => $('player').close();
showClips();
startIfReturning();
navigator.serviceWorker?.register('sw.js').catch(() => {});
