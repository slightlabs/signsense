// Drives the whole app in Chrome with a fake camera and GPS. Usage: node tests/browser.js [scenario...]
// Scenarios run side by side. "directions" uses the live Stadia Maps service (allowed from localhost).
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Guide, distance } from '../docs/guide.js';

const root = path.join(import.meta.dirname, '..'), data = process.env.SIGNSENSE_DATA || path.join(os.homedir(), 'signsense-data');
const film = path.join(data, 'work/camera.y4m'), sleep = ms => new Promise(r => setTimeout(r, ms));

const scenarios = {
  async drive({ ev, st }) {
    await ev(`document.getElementById('start').click()`); await sleep(8000);
    const s = await st();
    assert.equal(s.limit, '50'); assert.match(s.status, /Recording · Watching/);
    assert.deepEqual((await ev('said')).slice(0, 3), ['SignSense started', 'Speed limit 50', 'Slow down. The limit is 50']);
    await ev(`document.getElementById('stop').click()`); await sleep(1200);
    assert.equal(await ev(`document.querySelectorAll('#clips li').length`), 1);
  },
  async maps({ ev, st, hide, cdp }) {
    await ev(`window.opened=[];window.open=u=>{opened.push(u);return null}`);
    await ev(`(()=>{document.getElementById('destination').value='Taupō & Lake';document.getElementById('go').click()})()`);
    assert.equal(new URL(await ev('opened[0]')).searchParams.get('destination'), 'Taupō & Lake');
    await hide(true); await hide(false); await sleep(6500);
    assert.equal((await st()).limit, '50', 'starts by itself on return');
    await hide(true); await ev(`document.getElementById('video').srcObject.getTracks().forEach(t=>t.stop())`); await hide(false); await sleep(3500);
    const s = await st(); assert.equal(s.limit, '50', 'limit kept when the camera restarts'); assert.match(s.status, /Watching/);
    await ev(`document.getElementById('stop').click()`); await sleep(1000);
    await ev(`delete document.hidden;sessionStorage.startOnReturn=Date.now()`); await cdp('Page.reload'); await sleep(3500);
    assert.equal((await st()).driving, true, 'resumes after the phone closed the page');
  },
  async offline({ ev, cdp, server }) {
    await sleep(2500); server.kill(); await sleep(400);
    await cdp('Page.reload'); await sleep(2500);
    await ev(`document.getElementById('start').click()`); await sleep(8000);
    assert.ok((await ev('said')).includes('Speed limit 50'));
  },
  async key({ ev }) {
    // The service is faked here: only 'good-key' is accepted, and every address used is recorded.
    await ev(`window.urls=[];const real=fetch;window.fetch=(u,o)=>{u=String(u);if(!u.includes('stadiamaps'))return real(u,o);urls.push(u);
      return Promise.resolve(new URL(u).searchParams.get('api_key')==='good-key'?Response.json({features:[]}):new Response('{}',{status:401}))};window.confirm=()=>true`);
    const link = async k => { await ev(`(()=>{document.getElementById('settings').open=true;document.getElementById('stadiaKey').value=${JSON.stringify(k)};document.getElementById('linkKey').click()})()`); await sleep(500); };
    const seen = () => ev(`[document.getElementById('linkState').innerText,document.getElementById('linkMessage').textContent,document.getElementById('directions').value,localStorage.stadiaKey||'']`);
    await link('bad-key'); let s = await seen();
    assert.match(s[1], /did not accept/); assert.equal(s[3], '', 'a refused key is not kept');
    await link('  good-key '); s = await seen();
    assert.match(s[0], /linked ✓/); assert.deepEqual(s.slice(2), ['signsense', 'good-key']);
    await ev(`(()=>{document.getElementById('destination').value='Nowhere';document.getElementById('go').click()})()`); await sleep(800);
    assert.equal(new URL(await ev('urls.at(-1)')).searchParams.get('api_key'), 'good-key');
    await ev(`document.getElementById('unlinkKey').click()`); s = await seen();
    assert.match(s[0], /not linked/); assert.deepEqual(s.slice(2), ['google', '']);
  },
  async map({ ev, gps, cdp, shot }) {
    // Real map tiles and route. Set SHOTS=<folder> to keep pictures.
    const trip = await ev(`import('./directions.js').then(d=>d.findRoute({lat:-41.2790,lon:174.7803},{lat:-41.3272,lon:174.8076}))`);
    const g = new Guide(trip, {}), at = m => { const i = Math.max(1, g.pts.findIndex(p => p.d >= m)), a = g.pts[i - 1], b = g.pts[i], t = b.d > a.d ? (m - a.d) / (b.d - a.d) : 0; return { lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) }; };
    const seen = () => ev(`({split:document.getElementById('drive').classList.contains('split'),note:document.getElementById('mapNote').textContent,canvas:!!document.querySelector('#map canvas'),me:!!document.querySelector('#map .me'),credit:document.querySelector('#map .maplibregl-ctrl-attrib')?.innerText||'',status:document.getElementById('status').textContent,limit:document.querySelector('#limit b').textContent})`);
    const start = g.turns[0].at - 150; await gps(at(start), 0);
    await ev(`(()=>{const d=document.getElementById('directions');d.value='signsense';d.dispatchEvent(new Event('change'));document.getElementById('destination').value='Wellington Airport';document.getElementById('go').click()})()`);
    await sleep(3500); await ev(`document.querySelector('#places button').click()`); await sleep(3000);
    for (let i = 1; i <= 7; i++) { await gps(at(start + i * 11), 11); await sleep(1000); }
    let s = await seen();
    assert.equal(s.split, true); assert.ok(s.canvas && s.me, 'map and position arrow drawn'); assert.equal(s.note, '', 'map loaded');
    assert.match(s.credit, /Stadia Maps.*OpenStreetMap/s); assert.match(s.status, /Watching/); assert.equal(s.limit, '50', 'signs still read beside the map');
    await shot('map_side');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 400, height: 820, deviceScaleFactor: 2, mobile: true });
    for (let i = 8; i <= 10; i++) { await gps(at(start + i * 11), 11); await sleep(1000); }
    await shot('map_upright');
    await ev(`document.getElementById('mapToggle').click()`); await sleep(400);
    s = await seen(); assert.equal(s.split, false); assert.equal(s.canvas, false, 'map removed when hidden');
    await ev(`document.getElementById('mapToggle').click()`); await sleep(400); await gps(at(start + 121), 11); await sleep(3500);
    s = await seen(); assert.ok(s.split && s.canvas && s.note === '', 'map comes back');
    // No signal when the map opens: say so, then try again by itself.
    await cdp('Network.enable'); await cdp('Network.setCacheDisabled', { cacheDisabled: true }); await cdp('Network.setBlockedURLs', { urls: ['*tiles.stadiamaps.com*'] });
    for (let i = 0; i < 2; i++) { await ev(`document.getElementById('mapToggle').click()`); await sleep(400); }
    await gps(at(start + 132), 11); await sleep(2000);
    assert.match((await seen()).note, /Check your signal/);
    await cdp('Network.setBlockedURLs', { urls: [] }); await sleep(7000);
    for (let i = 13; i < 18; i++) { await gps(at(start + i * 11), 11); await sleep(1000); }
    s = await seen(); assert.ok(s.canvas && s.note === '', `map recovers: ${JSON.stringify(s)}`);
  },
  async directions({ ev, st, gps }) {
    const trip = await ev(`import('./directions.js').then(d=>d.findRoute({lat:-41.2790,lon:174.7803},{lat:-41.3272,lon:174.8076}))`);
    const g = new Guide(trip, {}), at = m => { const i = Math.max(1, g.pts.findIndex(p => p.d >= m)), a = g.pts[i - 1], b = g.pts[i], t = b.d > a.d ? (m - a.d) / (b.d - a.d) : 0; return { lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) }; };
    // The whole trip at once, with GPS wobble: every turn announced, never "off route".
    let seed = 7; const wobble = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5) * 14;
    for (let m = 0; m < g.length && !g.arrived; m += 12) { const p = at(m); assert.equal(g.update({ lat: p.lat + wobble() / 111320, lon: p.lon + wobble() / 83600, accuracy: 7, speed: 12 }).offRoute, false, `at ${m} m`); }
    assert.ok(g.arrived); assert.deepEqual(g.turns.filter(t => !t.said && t.type !== 27 && !(t.type > 3 && t.type < 7)).map(t => t.text), []);
    // The first turn on screen in real time, then a wrong turn.
    const turn = g.turns[0].at; await gps(at(turn - 180), 0);
    await ev(`(()=>{const d=document.getElementById('directions');d.value='signsense';d.dispatchEvent(new Event('change'));document.getElementById('destination').value='Wellington Airport';document.getElementById('go').click()})()`);
    await sleep(3500); await ev(`document.querySelector('#places button').click()`); await sleep(3500);
    for (let m = turn - 170; m < turn - 20; m += 11) { await gps(at(m), 11); await sleep(700); }
    assert.match((await st()).turn, /\d m\s.*Whitmore/s);
    let p = at(turn - 20); for (let i = 0; i < 12; i++) { p = { lat: p.lat + 1e-4, lon: p.lon - 1.2e-4 }; await gps(p, 11); await sleep(700); }
    await sleep(2500); assert.ok(distance(p, at(turn)) > 100);
    assert.ok((await ev('said')).some(s => s.startsWith('New route.')), JSON.stringify(await ev('said')));
  },
};

async function run(name, port) {
  const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '-d', path.join(root, 'docs')], { stdio: 'ignore' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'signsense-')), debug = port + 100;
  const chrome = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${debug}`, `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${film}`, '--window-size=900,420', '--no-first-run', '--enable-unsafe-swiftshader', 'about:blank'], { stdio: 'ignore' });
  const problems = [];
  try {
    let page; for (let i = 0; i < 60 && !page; i++) { await sleep(250); page = await fetch(`http://127.0.0.1:${debug}/json`).then(r => r.json()).then(l => l.find(x => x.type === 'page')).catch(() => null); }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
    let n = 0; const waiting = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) waiting[d.id](d); else if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); };
    const cdp = (method, params = {}) => new Promise(r => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async expression => { const { result: r } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description); return r.result.value; };
    const gps = (p, speed) => cdp('Emulation.setGeolocationOverride', { latitude: p.lat, longitude: p.lon, accuracy: 6, speed, heading: 200 });
    const hide = h => ev(`Object.defineProperty(document,'hidden',{configurable:true,get:()=>${h}});document.dispatchEvent(new Event('visibilitychange'))`);
    const st = async () => JSON.parse(await ev(`JSON.stringify({driving:!document.getElementById('drive').hidden,limit:document.querySelector('#limit b').textContent,status:document.getElementById('status').textContent,turn:document.getElementById('turn').innerText})`));
    const shot = async f => process.env.SHOTS && fs.writeFileSync(path.join(process.env.SHOTS, `${f}.png`), Buffer.from((await cdp('Page.captureScreenshot')).result.data, 'base64'));
    await cdp('Runtime.enable'); await cdp('Page.enable');
    await cdp('Browser.grantPermissions', { permissions: ['geolocation', 'videoCapture', 'wakeLockScreen'] });
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'window.said=[];speechSynthesis.speak=u=>said.push(u.text);' });
    await gps({ lat: -41.3, lon: 174.8 }, 18);
    const beat = ['directions', 'map'].includes(name) ? 0 : setInterval(() => gps({ lat: -41.3 + Math.random() * 1e-4, lon: 174.8 }, 18), 500);
    try { await cdp('Page.navigate', { url: `http://localhost:${port}/` }); await sleep(1500); await scenarios[name]({ ev, st, hide, cdp, gps, server, shot }); } finally { clearInterval(beat); }
    assert.deepEqual(problems, []);
    console.log(`pass  ${name}`);
  } catch (e) { process.exitCode = 1; console.log(`FAIL  ${name}: ${e.message}`, problems); } finally {
    server.kill(); chrome.kill(); await sleep(500); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (!fs.existsSync(film)) {
  fs.mkdirSync(path.dirname(film), { recursive: true });
  const r = spawnSync(path.join(data, 'venv/bin/python'), [path.join(import.meta.dirname, 'make_camera.py'), `${data}/scenes/unlabelled/00002.ppm`, `${data}/nz-signs/50_round.png`, film], { stdio: 'inherit' });
  if (r.status) process.exit(1);
}
const wanted = process.argv.slice(2);
await Promise.all((wanted.length ? wanted : Object.keys(scenarios)).map((s, i) => run(s, 8470 + i)));
