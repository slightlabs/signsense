import { SignNet, detect } from './detector.js';

let net, canvas, ctx;
const ready = (async () => {
  const [meta, bin] = await Promise.all([
    fetch('model.json').then(r => { if (!r.ok) throw Error(`model.json ${r.status}`); return r.json(); }),
    fetch('model.bin').then(r => { if (!r.ok) throw Error(`model.bin ${r.status}`); return r.arrayBuffer(); }),
  ]);
  net = new SignNet(meta, bin);
  postMessage({ type: 'ready' });
})().catch(e => postMessage({ type: 'error', message: String(e.message || e) }));

onmessage = async ({ data: { frame, at } }) => {
  try {
    await ready;
    const { width, height } = frame;
    if (!canvas || canvas.width !== width || canvas.height !== height) {
      canvas = new OffscreenCanvas(width, height);
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    ctx.drawImage(frame, 0, 0);
    frame.close();
    const t = performance.now();
    const hits = detect(ctx.getImageData(0, 0, width, height), net);
    postMessage({ type: 'result', hits, at, width, height, ms: performance.now() - t });
  } catch (e) {
    postMessage({ type: 'error', message: String(e.message || e) });
  }
};
