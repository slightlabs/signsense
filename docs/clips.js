// Dashcam storage: short clips in IndexedDB, oldest unprotected ones deleted first.

const open = () => new Promise((res, rej) => {
  const r = indexedDB.open('dashcam', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('meta', { keyPath: 'id' });
    r.result.createObjectStore('video');
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
let dbp;
const db = () => dbp ??= open();

async function tx(mode, fn) {
  const t = (await db()).transaction(['meta', 'video'], mode);
  const req = fn(t.objectStore('meta'), t.objectStore('video'));
  return new Promise((res, rej) => {
    t.oncomplete = () => res(req?.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}

export const listClips = async () => (await tx('readonly', m => m.getAll())).sort((a, b) => b.id - a.id);
export const getVideo = id => tx('readonly', (m, v) => v.get(id));
export const deleteClip = id => tx('readwrite', (m, v) => { m.delete(id); v.delete(id); });
export const setKept = (clip, kept) => tx('readwrite', m => m.put({ ...clip, kept }));

/** People tap after the sign has gone by, so what matters is in the seconds before a mark. */
export const LEAD_MS = 12000;
/** The marks that concern a clip, with the second in the clip at which each was made (its end, if made just after it). */
export const marksIn = (marks, id, ms) => marks.filter(m => m.at >= id && m.at < id + ms + LEAD_MS)
  .map(m => ({ ...m, second: Math.round(Math.min(m.at - id, ms) / 1000) }));

export async function addClip(meta, blob, maxBytes) {
  await makeRoom(blob.size, maxBytes);
  await tx('readwrite', (m, v) => { m.put({ ...meta, size: blob.size, type: blob.type }); v.put(blob, meta.id); });
}

async function makeRoom(incoming, maxBytes) {
  const clips = await listClips();
  let used = clips.reduce((s, c) => s + c.size, 0);
  for (const c of clips.reverse()) {
    if (used + incoming <= maxBytes) return;
    if (c.kept) continue;
    await deleteClip(c.id);
    used -= c.size;
  }
  if (used + incoming > maxBytes) throw Error('Storage is full of kept clips');
}

/** Records a stream as back-to-back clips, each playable on its own. */
export class ClipRecorder {
  constructor(stream, { clipMs = 60000, maxBytes, onSaved, onError }) {
    Object.assign(this, { stream, clipMs, maxBytes, onSaved, onError });
    this.keepUntil = 0;
    this.marks = [];
    this.saving = Promise.resolve();
    this.mime = ['video/mp4;codecs=avc1.42E01F', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
      .find(t => MediaRecorder.isTypeSupported(t));
  }
  start() { this.active = true; this.#next(); }
  #next() {
    const id = Date.now(), parts = [];
    const rec = new MediaRecorder(this.stream, { mimeType: this.mime, videoBitsPerSecond: 4e6 });
    rec.ondataavailable = e => e.data.size && parts.push(e.data);
    rec.onerror = e => this.onError(e.error || Error('Recorder error'));
    rec.onstop = () => {
      const blob = new Blob(parts, { type: (this.mime || 'video/webm').split(';')[0] });
      if (!blob.size) return;
      const ms = Date.now() - id, marks = marksIn(this.marks, id, ms);
      const meta = { id, ms, kept: this.keepUntil >= id || marks.length > 0, marks };
      this.saving = this.saving.then(() => addClip(meta, blob, this.maxBytes)).then(this.onSaved, this.onError);
    };
    rec.start();
    const old = this.rec;
    this.rec = rec; this.clipId = id;
    if (old?.state === 'recording') old.stop(); // new one is already running, so no gap
    this.timer = setTimeout(() => this.active && this.#next(), this.clipMs);
  }
  /** Protect the clip being recorded now, and the one before it. */
  async keepCurrent() {
    this.keepUntil = Date.now();
    const [last] = await listClips();
    if (last && Date.now() - last.id < 2.5 * this.clipMs) await setKept(last, true);
  }
  /** Mark this moment as a mistake and keep the clip, plus the one before it if this one has only just begun. */
  async markMistake(details) {
    const mark = { at: Date.now(), ...details };
    this.marks.push(mark);
    if (mark.at - this.clipId >= LEAD_MS) return;
    await this.saving;
    const last = (await listClips()).find(c => c.id < this.clipId);
    if (!last || last.marks?.some(m => m.at === mark.at)) return;
    const marks = marksIn([mark], last.id, last.ms);
    if (marks.length) await tx('readwrite', m => m.put({ ...last, kept: true, marks: [...(last.marks || []), ...marks] }));
  }
  async stop() {
    this.active = false;
    clearTimeout(this.timer);
    if (this.rec?.state === 'recording') {
      const done = new Promise(r => this.rec.addEventListener('stop', r, { once: true }));
      this.rec.stop();
      await done;
    }
    await this.saving;
  }
}
