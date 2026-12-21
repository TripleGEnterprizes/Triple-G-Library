// Makes chapter videos on a free GitHub runner: the chapter's pictures are shown in turn, timed to the audio.
// Needs ffmpeg, API_URL and RUNNER_TOKEN. Keeps going until nothing is waiting or time is nearly up.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const API = (process.env.API_URL || '').replace(/\/$/, ''), TOKEN = process.env.RUNNER_TOKEN || '';
const STOP_AFTER = Number(process.env.STOP_CLAIMING_MINUTES || 40) * 60_000, started = Date.now(), SIZE = 720;

/** How long each picture is shown: from where its scene starts in the text, as a share of the audio. */
export function durations(starts, chars, seconds) {
  const times = starts.map(s => Math.min(Math.max(s / chars, 0), 1) * seconds);
  return times.map((t, i) => Math.max((i + 1 < times.length ? times[i + 1] : seconds) - t, 0.2));
}
/** The text file ffmpeg's concat reader wants: each picture and how long it stays. */
export const concatList = (files, lengths) => files.map((f, i) => `file '${f}'\nduration ${lengths[i].toFixed(3)}\n`).join('') + `file '${files.at(-1)}'\n`;

export function makeVideo(dir, files, lengths, audio, out) {
  writeFileSync(join(dir, 'list.txt'), concatList(files, lengths));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-i', audio,
    '-vf', `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=decrease,pad=${SIZE}:${SIZE}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p`,
    '-r', '4', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '30', '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
}
export const secondsOf = file => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());

if (process.argv[1] && process.argv[1].endsWith('video.mjs') && process.env.NO_RUN !== '1') {
  if (!API || TOKEN.length < 32) { console.error('API_URL and RUNNER_TOKEN are needed'); process.exit(1); }
  const call = async (path, method = 'GET', body, type = 'application/json', raw = false) => {
    for (let tries = 1; ; tries++) {
      try {
        const res = await fetch(`${API}/api/runner/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, ...(body && { 'content-type': type }) }, body: body && (type === 'application/json' ? JSON.stringify(body) : body) });
        if (res.status >= 500 && tries < 4) throw new Error('server ' + res.status);
        return raw && res.ok ? Buffer.from(await res.arrayBuffer()) : { status: res.status, ...(await res.json().catch(() => ({}))) };
      } catch (e) { if (tries >= 4) throw e; await new Promise(r => setTimeout(r, 2000 * tries)); }
    }
  };
  let failures = 0, made = 0;
  while (Date.now() - started < STOP_AFTER && failures < 3) {
    const { chapter, status } = await call('claim-video', 'POST', {});
    if (status !== 200) { console.error('claim refused', status); process.exit(1); }
    if (!chapter) break;
    const path = `video/${chapter.book}/${chapter.idx}`, dir = mkdtempSync(join(tmpdir(), 'video-'));
    try {
      const info = await call(`${path}/info`);
      if (info.status !== 200 || !info.scenes?.length) throw new Error('no pictures');
      const files = [];
      for (const s of info.scenes) {
        const img = await call(`${path}/scene/${s.n}`, 'GET', undefined, undefined, true);
        if (!Buffer.isBuffer(img)) throw new Error('missing picture ' + s.n);
        const f = join(dir, `s${s.n}.jpg`); writeFileSync(f, img); files.push(f);
      }
      const audio = await call(`${path}/audio`, 'GET', undefined, undefined, true);
      if (!Buffer.isBuffer(audio)) throw new Error('missing audio');
      const mp3 = join(dir, 'audio.mp3'); writeFileSync(mp3, audio);
      await call(`${path}/beat`, 'POST');
      const out = join(dir, 'out.mp4');
      makeVideo(dir, files, durations(info.scenes.map(s => s.start), info.chars, secondsOf(mp3)), mp3, out);
      const up = await call(`${path}/video`, 'PUT', readFileSync(out), 'video/mp4');
      if (up.status === 409) console.log(`chapter ${chapter.idx} of ${chapter.book} already has a video`);
      else if (up.status !== 200) throw new Error('upload refused ' + up.status + ' ' + (up.error || ''));
      else { made++; failures = 0; console.log(`made video for chapter ${chapter.idx} (${info.scenes.length} pictures)`); }
    } catch (e) {
      failures++; console.error(`chapter ${chapter.idx} failed: ${e.message}`);
      await call(`${path}/release`, 'POST').catch(() => {});
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  console.log(`done: ${made} videos made`);
}
