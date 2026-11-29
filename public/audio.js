// Makes one chapter's audio, piece by piece, keeping finished pieces so it can resume.
import { splitText } from './speech.js';
import * as store from './store.js';

export const VOICES = [['af_heart', 'Heart (US, woman)'], ['af_bella', 'Bella (US, woman)'], ['am_michael', 'Michael (US, man)'], ['am_fenrir', 'Fenrir (US, man)'], ['bf_emma', 'Emma (British, woman)'], ['bm_george', 'George (British, man)']];
let worker, fastLoaded, seq = 0;
function reset() { worker?.terminate(); worker = null; }
function speak(msg, signal, onModel) {
  if (worker && fastLoaded !== msg.fast) reset();
  worker ||= new Worker('tts-worker.js', { type: 'module' }); fastLoaded = msg.fast;
  const id = ++seq;
  return new Promise((ok, fail) => {
    const stop = () => { reset(); fail(new DOMException('Stopped', 'AbortError')); };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    const end = () => signal.removeEventListener('abort', stop);
    worker.onmessage = ({ data }) => {
      if (data.type === 'model') return onModel(data.loaded / data.total);
      if (data.id !== id) return;
      end();
      if (data.type === 'done') ok(data.blob); else { reset(); fail(new Error(`The voice could not run: ${data.message}`)); }
    };
    worker.onerror = e => { end(); reset(); fail(new Error(`The voice could not start${e.message ? ': ' + e.message : ''}`)); };
    worker.postMessage({ ...msg, id });
  });
}

/** key identifies the chapter on this device. onProgress({fraction, secondsLeft, model}) */
export async function makeAudio({ key, text, voice, fast = false, signal, onProgress }) {
  const pieces = splitText(text), prefix = `${key}:${voice}:${text.length}:`;
  if (!pieces.length) throw new Error('This chapter has no text to read.');
  const have = new Set(await store.list('parts', prefix));
  const total = pieces.reduce((n, p) => n + p.length, 0), out = [];
  let done = 0, spent = 0, made = 0, wake;
  try { wake = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    for (const [i, piece] of pieces.entries()) {
      signal.throwIfAborted();
      const k = prefix + String(i).padStart(5, '0');
      let blob = have.has(k) ? await store.get('parts', k) : null;
      if (!blob) {
        let from = performance.now(); // the first voice download is not counted in the estimate
        // The voice download can drop on the first try, so try a few times
        for (let attempt = 1; ; attempt++) {
          try { blob = await speak({ text: piece, voice, fast }, signal, f => { from = performance.now(); onProgress({ fraction: done / total, model: f }); }); break; }
          catch (e) {
            if (attempt >= 3 || !/fetch|network/i.test(e.message)) throw e;
            await new Promise(r => setTimeout(r, attempt * 2000)); from = performance.now();
          }
        }
        spent += performance.now() - from; made += piece.length;
        await store.put('parts', k, blob);
      }
      out.push(blob); done += piece.length;
      onProgress({ fraction: done / total, secondsLeft: made ? Math.round(spent / made * (total - done) / 1000) : null });
    }
  } finally { wake?.release().catch(() => {}); }
  return { blob: new Blob(out, { type: 'audio/mpeg' }), forget: () => store.drop('parts', prefix) };
}
