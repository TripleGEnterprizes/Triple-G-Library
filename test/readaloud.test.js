import test from 'node:test'; import assert from 'node:assert/strict';
import { splitText } from '../public/speech.js';
import { readAloud, pickVoice, supported } from '../public/readaloud.js';

// A stand-in for the browser's speechSynthesis: pieces finish only when the test says so
function fakeSynth() {
  const synth = { spoken: [], current: null, cancels: 0,
    speak(u) { this.spoken.push(u); this.current = u; },
    cancel() { this.cancels++; const u = this.current; this.current = null; u?.onerror?.({ error: 'interrupted' }); },
    finish() { const u = this.current; this.current = null; u.onend(); } };
  class Utterance { constructor(text) { this.text = text; } }
  const saved = new Map();
  const store = { get: k => saved.get(k) ?? null, set: (k, v) => saved.set(k, v), remove: k => saved.delete(k) };
  const events = [];
  const reader = readAloud({ synth, Utterance, store, onchange: e => events.push(e) });
  return { synth, reader, saved, events };
}
const chapter = Array.from({ length: 8 }, (_, n) => `Sentence number ${n} is here and it is long enough to matter ${'word '.repeat(20)}.`).join(' ');

test('splitting: abbreviations stay readable, long sentences are cut, empty chapters give nothing', () => {
  const parts = splitText('Dr. Smith met Mr. Jones at 4 p.m. on the corner. They talked.');
  assert.ok(parts.join(' ').includes('Dr. Smith met Mr. Jones'));
  const long = splitText('word '.repeat(400) + 'end.');
  assert.ok(long.length > 1 && long.every(p => p.length <= 300));
  assert.deepEqual(splitText(''), []);
  assert.deepEqual(splitText('   \n\n  '), []);
});

test('plays piece after piece, pauses and resumes at the same piece', () => {
  const { synth, reader } = fakeSynth();
  reader.load('k1', chapter);
  assert.ok(reader.total > 2);
  assert.equal(reader.play(), true);
  assert.equal(reader.state, 'playing');
  synth.finish(); synth.finish();
  assert.equal(reader.index, 2);
  reader.pause();
  assert.equal(reader.state, 'paused');
  assert.equal(synth.current, null, 'pausing silences the device');
  const before = synth.spoken.length;
  reader.play();
  assert.equal(synth.spoken.length, before + 1);
  assert.equal(synth.spoken.at(-1).text, splitText(chapter)[2]);
});

test('stop silences it, and the place is kept for this chapter on this device', () => {
  const { synth, reader, saved } = fakeSynth();
  reader.load('k1', chapter); reader.play(); synth.finish();
  reader.stop();
  assert.equal(reader.state, 'stopped'); assert.equal(synth.current, null);
  assert.equal(saved.get('k1'), '1');
  reader.load('k2', 'Another chapter. Short.');
  assert.equal(reader.index, 0);
  reader.load('k1', chapter);
  assert.equal(reader.index, 1, 'coming back resumes at the saved piece');
  reader.play();
  assert.equal(synth.spoken.at(-1).text, splitText(chapter)[1]);
});

test('leaving the chapter stops reading, and a cancelled piece never starts the next one', () => {
  const { synth, reader } = fakeSynth();
  reader.load('k1', chapter); reader.play();
  const old = synth.current, count = synth.spoken.length;
  reader.load('k2', 'Next chapter text.');
  assert.equal(reader.state, 'stopped'); assert.equal(synth.current, null);
  old.onend(); // a late end event from the old chapter
  assert.equal(synth.spoken.length, count);
});

test('finishing the chapter stops and starts from the top next time', () => {
  const { synth, reader, saved } = fakeSynth();
  reader.load('k1', 'One. Two.'); reader.play(); synth.finish();
  assert.equal(reader.state, 'stopped'); assert.equal(saved.has('k1'), false); assert.equal(reader.index, 0);
});

test('an empty chapter does not start', () => {
  const { synth, reader } = fakeSynth();
  reader.load('k1', '');
  assert.equal(reader.play(), false); assert.equal(synth.spoken.length, 0);
});

test('speed and voice are passed to each piece; changing speed while reading restarts that piece', () => {
  const { synth, reader } = fakeSynth();
  const v = { name: 'Local', lang: 'en-US', localService: true };
  reader.setVoice(v); reader.load('k1', chapter); reader.play(); synth.finish();
  reader.setRate('1.5');
  const u = synth.spoken.at(-1);
  assert.equal(u.rate, 1.5); assert.equal(u.voice, v); assert.equal(u.text, splitText(chapter)[1]);
});

test('a real speech error stops reading and says so', () => {
  const { synth, reader, events } = fakeSynth();
  reader.load('k1', chapter); reader.play();
  synth.current.onerror({ error: 'synthesis-failed' });
  assert.equal(reader.state, 'stopped'); assert.equal(events.at(-1).error, 'synthesis-failed');
});

test('English voices on the device come first; network-only voices are flagged', () => {
  const net = { name: 'Cloud', lang: 'en-US', localService: false, default: true };
  const here = { name: 'Here', lang: 'en-GB', localService: true };
  const french = { name: 'Fr', lang: 'fr-FR', localService: true };
  assert.deepEqual(pickVoice([net, french, here]), { voice: here, local: true });
  assert.deepEqual(pickVoice([net, french]), { voice: net, local: false });
  assert.deepEqual(pickVoice([]), { voice: null, local: true });
});

test('the button is only offered where the browser can speak', () => {
  assert.equal(supported({}), false);
  assert.equal(supported({ speechSynthesis: {} }), false);
  assert.equal(supported({ speechSynthesis: {}, SpeechSynthesisUtterance: class {} }), true);
});
