// Read aloud now: the device's own voice reads the chapter straight away. Nothing is made or saved
// except the place (which piece of the chapter) on this device.
import { splitText } from './speech.js';

export const supported = (w = globalThis) => !!(w.speechSynthesis && w.SpeechSynthesisUtterance);

/** English voices that stay on the device come first, so the book text does not leave it. */
export function pickVoice(voices = []) {
  const english = voices.filter(v => /^en\b/i.test(v.lang || ''));
  const pool = english.length ? english : voices;
  const best = list => list.find(v => v.default) || list.find(v => /^en[-_](US|GB)/i.test(v.lang || '')) || list[0] || null;
  const local = pool.filter(v => v.localService);
  if (local.length) return { voice: best(local), local: true };
  // No list yet (some browsers load it later) means the browser's own default: no warning
  return { voice: best(pool), local: !pool.length };
}

/**
 * One reader for the whole app. `store` keeps the place: { get(key), set(key, value), remove(key) }.
 * Pausing cancels and remembers the piece, because pause() is unreliable on some phones.
 */
export function readAloud({ synth, Utterance, store, onchange = () => {} }) {
  let pieces = [], idx = 0, key = null, state = 'stopped', rate = 1, voice = null, turn = 0;
  const tell = error => onchange({ state, index: idx, total: pieces.length, error });
  const save = () => { if (key) store.set(key, String(idx)); };
  function halt(next) {
    turn++; // handlers of the cancelled piece see an old turn and do nothing
    synth.cancel();
    state = next; save(); tell();
  }
  function speakFrom(i) {
    const mine = ++turn;
    synth.cancel();
    if (i >= pieces.length) { // finished the chapter: next time starts at the top
      idx = 0; state = 'stopped'; if (key) store.remove(key); return tell();
    }
    idx = i; save();
    const u = new Utterance(pieces[i]);
    u.rate = rate;
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.onend = () => { if (mine === turn && state === 'playing') speakFrom(i + 1); };
    u.onerror = e => {
      if (mine !== turn || state !== 'playing' || ['interrupted', 'canceled'].includes(e?.error)) return;
      turn++; state = 'stopped'; tell(e?.error || 'error');
    };
    state = 'playing'; synth.speak(u); tell();
  }
  return {
    /** A new chapter: stops whatever was reading and picks up this chapter's saved place. */
    load(newKey, text) {
      if (state !== 'stopped') halt('stopped');
      pieces = splitText(text || ''); key = newKey;
      const saved = Number(key && store.get(key));
      idx = Number.isInteger(saved) && saved > 0 && saved < pieces.length ? saved : 0;
      tell();
    },
    play() {
      if (!pieces.length) return false;
      speakFrom(idx); return true;
    },
    pause() { if (state === 'playing') halt('paused'); },
    stop() { if (state !== 'stopped') halt('stopped'); },
    restart() { idx = 0; if (key) store.remove(key); if (state === 'playing') speakFrom(0); else tell(); },
    setRate(r) { rate = Number(r) || 1; if (state === 'playing') speakFrom(idx); },
    setVoice(v) { voice = v || null; },
    get state() { return state; },
    get index() { return idx; },
    get total() { return pieces.length; },
  };
}
