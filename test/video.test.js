import test from 'node:test'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.NO_RUN = '1';
const { durations, concatList, makeVideo, secondsOf } = await import('../runner/video.mjs');
test('each picture is shown for its share of the audio', () => {
  const d = durations([0, 250, 750], 1000, 100);
  assert.deepEqual(d.map(Math.round), [25, 50, 25]);
  assert.equal(Math.round(d.reduce((a, b) => a + b)), 100);
  assert.ok(durations([0, 0], 10, 5).every(x => x >= 0.2)); // a scene is never shorter than a moment
  assert.match(concatList(['a.jpg', 'b.jpg'], [1, 2]), /file 'a.jpg'\nduration 1.000\nfile 'b.jpg'\nduration 2.000\nfile 'b.jpg'\n$/);
});
test('the video is as long as the audio and plays it', { skip: (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return false; } catch { return 'ffmpeg is not installed'; } })() }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'v-')), files = [];
  for (const [i, c] of ['red', 'green', 'blue'].entries()) {
    const f = join(dir, `${i}.jpg`); files.push(f);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${c}:s=1024x1024`, '-frames:v', '1', f]);
  }
  const mp3 = join(dir, 'a.mp3');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=12', '-ac', '1', '-b:a', '48k', mp3]);
  const out = join(dir, 'o.mp4');
  makeVideo(dir, files, durations([0, 300, 700], 1000, secondsOf(mp3)), mp3, out);
  const seconds = secondsOf(out);
  assert.ok(Math.abs(seconds - 12) < 0.6, `video is ${seconds} s`);
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out]).toString();
  assert.match(streams, /video/); assert.match(streams, /audio/);
});
