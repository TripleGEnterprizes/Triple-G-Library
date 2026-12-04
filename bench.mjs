import { KokoroTTS } from 'kokoro-js';
const text = process.argv[2] === 'long' ? ('The harbour was quiet that morning, and the fishermen had already pushed their boats out past the reef. ' .repeat(8)).trim() : 'The harbour was quiet that morning, and the fishermen had already pushed their boats out past the reef. A cold wind came off the water and carried the smell of salt and diesel across the empty market.';
const t0 = Date.now();
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'cpu' });
const load = (Date.now() - t0) / 1000;
await tts.generate('Warm up.', { voice: 'af_heart' });
const t1 = Date.now(); let seconds = 0, chars = 0;
for (let i = 0; i < 3; i++) { const a = await tts.generate(text, { voice: 'af_heart' }); seconds += a.audio.length / a.sampling_rate; chars += text.length; }
const wall = (Date.now() - t1) / 1000;
console.log(JSON.stringify({ id: process.argv[3] || 'one', load, audioSeconds: +seconds.toFixed(1), wall: +wall.toFixed(1), speedVsRealtime: +(seconds / wall).toFixed(2), charsPerSecond: +(chars / wall).toFixed(1) }));
