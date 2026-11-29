// Runs the Kokoro voice away from the screen so the app stays responsive. Returns MP3 pieces.
import { withBackup } from './voice-files.js';
self.fetch = withBackup(self.fetch.bind(self));
const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let ready;
function load(fast) {
  return ready ||= (async () => {
    const [{ KokoroTTS }, lame] = await Promise.all([
      import('https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js'),
      import('https://cdn.jsdelivr.net/npm/@breezystack/lamejs@1.2.7/dist/lamejs.js'),
    ]);
    const files = {};
    const tts = await KokoroTTS.from_pretrained(MODEL, {
      device: fast ? 'webgpu' : 'wasm', dtype: fast ? 'fp32' : 'q8',
      progress_callback: p => {
        if (p.status !== 'progress' || !p.total) return;
        files[p.file] = [p.loaded, p.total];
        if (!/\.onnx$/.test(p.file)) return;
        postMessage({ type: 'model', loaded: p.loaded, total: p.total });
      },
    });
    return { tts, lame };
  })().catch(e => { ready = null; throw e; });
}
function mp3(lame, samples, rate) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
  const enc = new lame.Mp3Encoder(1, rate, 48), out = [];
  for (let i = 0; i < pcm.length; i += 1152) out.push(enc.encodeBuffer(pcm.subarray(i, i + 1152)));
  out.push(enc.flush());
  return new Blob(out.map(b => new Uint8Array(b)), { type: 'audio/mpeg' });
}
onmessage = async ({ data: { id, text, voice, fast } }) => {
  try {
    const { tts, lame } = await load(fast);
    postMessage({ type: 'speaking', id });
    const audio = await tts.generate(text, { voice });
    postMessage({ type: 'done', id, blob: mp3(lame, audio.audio, audio.sampling_rate) });
  } catch (e) { postMessage({ type: 'error', id, message: e?.message || String(e) }); }
};
