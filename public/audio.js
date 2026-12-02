// Makes one chapter's audio, piece by piece, keeping finished pieces so it can resume.
import { splitText } from './speech.js';
import * as store from './store.js';
import { watch, limit, nextTry } from './stall.js';
import { voicedPieces, signature } from './dialogue.js';

export const VOICES = [['af_heart', 'Heart (US, woman)'], ['af_bella', 'Bella (US, woman)'], ['am_michael', 'Michael (US, man)'], ['am_fenrir', 'Fenrir (US, man)'], ['bf_emma', 'Emma (British, woman)'], ['bm_george', 'George (British, man)']];
let worker, fastLoaded, seq = 0;
function reset() { worker?.terminate(); worker = null; }
function speakOnce(msg, signal, { onModel, onSpeaking }, rate) {
  if (worker && fastLoaded !== msg.fast) reset();
  worker ||= new Worker('tts-worker.js', { type: 'module' }); fastLoaded = msg.fast;
  const id = ++seq;
  return new Promise((ok, fail) => {
    let quiet;
    const stop = () => { end(); reset(); fail(new DOMException('Stopped', 'AbortError')); };
    const end = () => { quiet?.stop(); signal.removeEventListener('abort', stop); };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    // A voice that goes silent is restarted instead of being waited on for ever
    quiet = watch(limit({ speaking: false }), () => { end(); reset(); fail(Object.assign(new Error('The voice stopped responding.'), { stalled: true })); });
    worker.onmessage = ({ data }) => {
      if (data.type === 'model') { quiet.heard(); return onModel(data.loaded / data.total); }
      if (data.id !== id) return;
      if (data.type === 'speaking') { quiet.heard(limit({ speaking: true, fast: msg.fast, letters: msg.text.length, rate })); return onSpeaking?.(); }
      end();
      if (data.type === 'done') ok(data.blob); else { reset(); fail(new Error(`The voice could not run: ${data.message}`)); }
    };
    worker.onerror = e => { end(); reset(); fail(new Error(`The voice could not start${e.message ? ': ' + e.message : ''}`)); };
    worker.postMessage({ ...msg, id });
  });
}

// Retries a dropped download or a stuck voice, and goes on without the graphics chip if that keeps failing
async function speak(msg, signal, on, rate) {
  let { fast } = msg;
  const failed = { network: 0, voice: 0 };
  for (;;) {
    try { return { blob: await speakOnce({ ...msg, fast }, signal, on, fast === msg.fast ? rate : 0), fast }; }
    catch (e) {
      if (e.name === 'AbortError') throw e;
      const next = nextTry(e, fast, failed);
      if (!next) throw e;
      if (next.fast !== fast) on.onSlower?.();
      fast = next.fast;
      await new Promise(r => setTimeout(r, next.wait));
    }
  }
}

const SAMPLE = 'Hello. This is how I sound when I read your books aloud. Chapter one begins here.';
/** A short sample of a voice, made once on this device and then kept. */
export async function previewVoice({ voice, fast = false, signal, onProgress }) {
  const key = `preview:${voice}`;
  let blob = await store.get('parts', key).catch(() => null);
  if (!blob) {
    onProgress({ stage: 'starting' });
    ({ blob } = await speak({ text: SAMPLE, voice, fast }, signal, {
      onModel: f => onProgress({ stage: f < 1 ? 'download' : 'starting', model: f }), onSpeaking: () => onProgress({ stage: 'speaking' }) }));
    await store.put('parts', key, blob).catch(() => {});
  }
  return blob;
}

/** key identifies the chapter on this device. onProgress({stage: 'starting' | 'download' | 'speaking' | 'done', part, parts,
 *  fraction, model, secondsLeft, secondsPerCharacter, fast}). fast turns false if the graphics chip had to be dropped. */
export async function makeAudio({ key, text, voice, plan, fast = false, signal, onProgress }) {
  // With a plan, each piece has its own voice: the narrator's for narration, a character's for their lines
  const pieces = plan ? voicedPieces(text, { ...plan, narrator: voice }) : splitText(text).map(t => ({ text: t, voice })),
    prefix = `${key}:${plan ? signature({ ...plan, narrator: voice }) : voice}:${text.length}:`;
  if (!pieces.length) throw new Error('This chapter has no text to read.');
  const have = new Set(await store.list('parts', prefix));
  const total = pieces.reduce((n, p) => n + p.text.length, 0), out = [];
  let done = 0, spent = 0, made = 0, wake;
  try { wake = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    for (const [i, { text: piece, voice }] of pieces.entries()) {
      signal.throwIfAborted();
      const k = prefix + String(i).padStart(5, '0');
      let blob = have.has(k) ? await store.get('parts', k) : null;
      if (!blob) {
        let from = performance.now(); // loading the voice is not counted in the estimate
        const now = () => ({ part: i + 1, parts: pieces.length, fraction: done / total, fast,
          secondsLeft: made ? Math.round(spent / made * (total - done) / 1000) : null });
        if (!made) onProgress({ ...now(), stage: 'starting' });
        ({ blob, fast } = await speak({ text: piece, voice, fast }, signal, {
          onModel: f => { from = performance.now(); onProgress({ ...now(), stage: f < 1 ? 'download' : 'starting', model: f }); },
          onSpeaking: () => { from = performance.now(); onProgress({ ...now(), stage: 'speaking' }); },
          // Earlier timings no longer say anything about how long the rest will take
          onSlower: () => { fast = false; spent = 0; made = 0; onProgress({ ...now(), stage: 'slower' }); },
        }, made ? spent / made / 1000 : 0));
        spent += performance.now() - from; made += piece.length;
        await store.put('parts', k, blob);
      }
      out.push(blob); done += piece.length;
      onProgress({ stage: 'done', part: i + 1, parts: pieces.length, fraction: done / total, fast,
        secondsLeft: made ? Math.round(spent / made * (total - done) / 1000) : null, secondsPerCharacter: made ? spent / made / 1000 : null });
    }
  } finally { wake?.release().catch(() => {}); }
  return { blob: new Blob(out, { type: 'audio/mpeg' }), fast, forget: () => store.drop('parts', prefix) };
}
