// Makes chapter audio on a free GitHub runner. Asks the app for a chapter, reads it aloud with the same Kokoro voice the
// browser uses, and uploads the MP3. Keeps going until nothing is waiting or time is nearly up.
// Needs API_URL and RUNNER_TOKEN. Set FAKE_TTS=1 to use plain tones instead of the voice (for tests).
import lame from '@breezystack/lamejs';
import { splitText } from '../public/speech.js';

const API = (process.env.API_URL || '').replace(/\/$/, ''), TOKEN = process.env.RUNNER_TOKEN || '';
const STOP_CLAIMING_AFTER = Number(process.env.STOP_CLAIMING_MINUTES || 270) * 60_000, started = Date.now(), FAKE = process.env.FAKE_TTS === '1';

const call = async (path, method = 'GET', body, type = 'application/json') => {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(`${API}/api/runner/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, ...(body && { 'content-type': type }) }, body: body && (type === 'application/json' ? JSON.stringify(body) : body) });
      if (res.status >= 500 && tries < 4) throw new Error('server ' + res.status);
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    } catch (e) { if (tries >= 4) throw e; await new Promise(r => setTimeout(r, 2000 * tries)); }
  }
};

let voice;
async function speaker() {
  if (FAKE) return async text => ({ audio: Float32Array.from({ length: Math.min(24000, text.length * 300) }, (_, i) => Math.sin(i / 20) * 0.2), sampling_rate: 24000 });
  const { KokoroTTS } = await import('kokoro-js');
  const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
  return (text, v) => tts.generate(text, { voice: v });
}
function mp3(samples, rate) { // same settings as the browser: mono, 48 kbps
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
  const enc = new lame.Mp3Encoder(1, rate, 48), out = [];
  for (let i = 0; i < pcm.length; i += 1152) out.push(Buffer.from(enc.encodeBuffer(pcm.subarray(i, i + 1152))));
  out.push(Buffer.from(enc.flush()));
  return Buffer.concat(out);
}

if (process.env.SELF_TEST === '1') { // makes a short sample with the real voice and checks it, without the app
  const say0 = await speaker(), pieces = splitText('The harbour was quiet that morning, and the fishermen had already pushed their boats out past the reef. A cold wind came off the water.');
  const parts = [];
  for (const p of pieces) { const a = await say0(p, 'af_heart'); parts.push(mp3(a.audio, a.sampling_rate)); }
  const { writeFileSync } = await import('node:fs'); writeFileSync('sample.mp3', Buffer.concat(parts));
  console.log(`sample.mp3 ${Buffer.concat(parts).length} bytes from ${pieces.length} pieces`); process.exit(0);
}
if (!API || TOKEN.length < 32) { console.error('API_URL and RUNNER_TOKEN are needed'); process.exit(1); }
const say = await speaker();
let failures = 0, made = 0;
while (Date.now() - started < STOP_CLAIMING_AFTER && failures < 3) {
  const { chapters = [], status } = await call('claim', 'POST', { limit: 1 });
  if (status !== 200) { console.error('claim refused', status); process.exit(1); }
  if (!chapters.length) break;
  const c = chapters[0], path = `chapter/${c.book}/${c.idx}`;
  try {
    const { text, status: got } = await call(path);
    if (got !== 200 || !text) throw new Error('no text');
    const pieces = splitText(text), parts = [];
    for (const [i, piece] of pieces.entries()) {
      const a = await say(piece, c.voice);
      parts.push(mp3(a.audio, a.sampling_rate));
      if (i % 3 === 2) await call(`${path}/beat`, 'POST'); // keeps the claim alive
    }
    const up = await call(`${path}/audio`, 'PUT', Buffer.concat(parts), 'audio/mpeg');
    if (up.status === 409) console.log(`chapter ${c.idx} of ${c.book} was finished by someone else`);
    else if (up.status !== 200) throw new Error('upload refused ' + up.status);
    else { made++; failures = 0; console.log(`made chapter ${c.idx} (${pieces.length} pieces), ${Math.round((Date.now() - started) / 60000)} min in`); }
  } catch (e) {
    failures++; console.error(`chapter ${c.idx} failed: ${e.message}`);
    await call(`${path}/release`, 'POST').catch(() => {});
  }
}
console.log(`done: ${made} chapters made`);
