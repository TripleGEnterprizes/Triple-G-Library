// Text recognition for scanned PDFs, run on this device. Finished pages are kept so it can resume.
// The raw lines are what gets saved with the book, so later layout fixes apply without scanning again.
import { splitPage } from './layout.js';
const CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.esm.min.js';
const VERSION = 2; // change when saved page results become incompatible

function database() {
  return new Promise(ok => {
    try {
      const r = indexedDB.open('library-ocr', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('pages');
      r.onsuccess = () => ok(r.result); r.onerror = () => ok(null);
    } catch { ok(null); }
  });
}
const request = (db, mode, fn) => new Promise(ok => {
  if (!db) return ok(null);
  try {
    const t = db.transaction('pages', mode), r = fn(t.objectStore('pages'));
    t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => ok(null);
  } catch { ok(null); }
});
const range = hash => IDBKeyRange.bound(`${hash}:`, `${hash}:￿`);
export const forget = async hash => request(await database(), 'readwrite', s => s.delete(range(hash)));

export const arrange = raw => raw.map(p => splitPage(p.lines, p.width, p.height));
/** A scan saved with the book, if it fits this PDF. */
export const usable = (scan, pages) => scan?.version === VERSION && scan.pages?.length === pages;
export const keepScan = pages => ({ version: VERSION, pages });

/** Resolves with one {lines, width, height} per page; pass it to arrange(). */
export async function recognise(doc, hash, { onProgress, signal }) {
  const db = await database(), total = doc.numPages, results = new Array(total), todo = [];
  for (let i = 0; i < total; i++) {
    const saved = await request(db, 'readonly', s => s.get(`${hash}:${i}`));
    if (saved?.version === VERSION) results[i] = saved.page; else todo.push(i);
  }
  let done = total - todo.length, fresh = 0;
  const resumed = done, started = Date.now();
  onProgress({ done, total, resumed, secondsLeft: null });
  if (!todo.length) return results;
  const { createWorker } = (await import(CDN)).default;
  // Phones get one reader to avoid running out of memory
  const phone = /iPhone|iPad|Android/i.test(navigator.userAgent);
  const count = phone ? 1 : Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  const workers = [];
  let lock = await navigator.wakeLock?.request('screen').catch(() => null);
  const relock = async () => { if (!document.hidden) lock = await navigator.wakeLock?.request('screen').catch(() => null); };
  document.addEventListener('visibilitychange', relock);
  try {
    for (let w = 0; w < count; w++) {
      const worker = await createWorker('eng');
      workers.push(worker);
      // Automatic page layout, so margin notes are read apart from the main column
      await worker.setParameters({ tessedit_pageseg_mode: '3', user_defined_dpi: '200' });
    }
    let next = 0, failed = false;
    await Promise.all(workers.map(async worker => {
      const canvas = document.createElement('canvas');
      try {
        while (next < todo.length && !failed) {
          signal?.throwIfAborted();
          const i = todo[next++], page = await doc.getPage(i + 1);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(200 / 72, 2400 / Math.max(base.width, base.height)) });
          canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
          const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
          const lines = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines))
            .map(l => ({ text: l.text, conf: l.confidence, ...l.bbox }));
          results[i] = { width: canvas.width, height: canvas.height,
            lines: lines.map(l => ({ ...l, conf: Math.round(l.conf) })) };
          page.cleanup();
          await request(db, 'readwrite', s => s.put({ version: VERSION, page: results[i] }, `${hash}:${i}`));
          done++; fresh++;
          onProgress({ done, total, resumed, secondsLeft: Math.round((Date.now() - started) / fresh * (total - done) / 1000) });
        }
      } catch (e) { failed = true; throw e; }
      finally { canvas.width = canvas.height = 0; }
    }));
    return results;
  } finally {
    document.removeEventListener('visibilitychange', relock);
    lock?.release().catch(() => {});
    await Promise.all(workers.map(w => w.terminate().catch(() => {})));
  }
}
