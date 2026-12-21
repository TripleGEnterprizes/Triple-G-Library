import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { handle } from '../src/api.js';
import { runner, allowed, fingerprint } from '../src/runner.js';
test('the cloud helper claims, reads and uploads only what it was given', async () => {
  const { env, dispose } = await getPlatformProxy({ persist: false, remoteBindings: false });
  try {
    const r2 = env.FILES;
    env.FILES = { createMultipartUpload: (k, o) => r2.createMultipartUpload(k, o), resumeMultipartUpload: (k, u) => r2.resumeMultipartUpload(k, u), head: k => r2.head(k), list: o => r2.list(o), delete: k => r2.delete(k), get: k => r2.get(k),
      put: async (k, v, o) => r2.put(k, v instanceof ReadableStream ? await new Response(v).arrayBuffer() : v, o) };
    for (const s of fs.readdirSync('migrations').sort().flatMap(f => fs.readFileSync('migrations/' + f, 'utf8').split('\n')).filter(l => /^(CREATE|ALTER)/.test(l))) await env.DB.prepare(s.replace(/;$/, '')).run();
    const api = async (user, method, path, body) => { const r = await handle(new Request('http://x/api/' + path, { method, body: body && JSON.stringify(body) }), env, user); return { status: r.status, ...(await r.json()) }; };
    const T = 1_000_000, call = async (path, method = 'GET', body, now = T, headers = {}) => { const r = await runner(new Request('http://x/api/runner/' + path, { method, headers, body: body && (body instanceof Uint8Array ? body : JSON.stringify(body)) }), env, path, now); return { status: r.status, ...(await r.json()) }; };
    // A book with two chapters
    const { id } = await api('u1', 'POST', 'books', { title: 'T', fileHash: 'b'.repeat(64) });
    for (const i of [0, 1]) await api('u1', 'PUT', `books/${id}/chapters/${i}`, { title: 'C' + i, text: 'Chapter text ' + i });
    await api('u1', 'POST', `books/${id}/finish`, { count: 2 });
    // Tokens: only a fingerprint is kept, and short or unknown tokens are refused
    const token = 'x'.repeat(40);
    await env.DB.prepare('INSERT INTO runner_tokens (hash, label, created_at) VALUES (?,?,?)').bind(await fingerprint(token), 'test', 1).run();
    const withToken = t => new Request('http://x/api/runner/queue', { headers: t ? { authorization: 'Bearer ' + t } : {} });
    assert.equal(await allowed(withToken(token), env), true);
    assert.equal(await allowed(withToken('y'.repeat(40)), env), false);
    assert.equal(await allowed(withToken('short'), env), false);
    assert.equal(await allowed(withToken(), env), false);
    // Nothing is made until the book is switched on, and only its owner can do that
    assert.equal((await call('queue')).waiting, 0);
    assert.equal((await api('u2', 'PUT', `books/${id}/cloud-audio`, { voice: 'af_heart' })).status, 403);
    assert.equal((await api('u1', 'PUT', `books/${id}/cloud-audio`, { voice: '../x' })).status, 400);
    assert.equal((await api('u1', 'PUT', `books/${id}/cloud-audio`, { voice: 'af_heart' })).status, 200);
    assert.equal((await api('u1', 'GET', `books/${id}`)).cloudVoice, 'af_heart');
    assert.equal((await call('queue')).waiting, 2);
    // Claims go in chapter order and nobody else gets the same chapter until the claim runs out
    const first = await call('claim', 'POST', { limit: 1 });
    assert.deepEqual(first.chapters, [{ book: id, idx: 0, title: 'C0', voice: 'af_heart' }]);
    assert.deepEqual((await call('claim', 'POST', { limit: 5 }, T + 1000)).chapters.map(c => c.idx), [1]);
    assert.equal((await call('claim', 'POST', { limit: 1 }, T + 2000)).chapters.length, 0);
    assert.equal((await call('queue', 'GET', null, T + 2000)).waiting, 0);
    assert.equal((await call(`chapter/${id}/0`, 'GET', null, T + 2000)).text, 'Chapter text 0');
    // A claim that was not renewed runs out, and a beat renews it
    assert.equal((await call(`chapter/${id}/0`, 'GET', null, T + 11 * 60_000)).status, 409);
    assert.equal((await call(`chapter/${id}/0/beat`, 'POST', null, T + 9 * 60_000)).status, 200);
    assert.equal((await call(`chapter/${id}/0`, 'GET', null, T + 11 * 60_000)).status, 200);
    assert.equal((await call('queue', 'GET', null, T + 11 * 60_000)).waiting, 1); // only chapter 1 lost its claim
    // Upload: must be an MP3, ends the claim, and cannot be repeated
    const mp3 = new Uint8Array([1, 2, 3, 4]);
    assert.equal((await call(`chapter/${id}/0/audio`, 'PUT', mp3, T + 9 * 60_000, { 'content-type': 'audio/wav', 'content-length': '4' })).status, 413);
    assert.equal((await call(`chapter/${id}/0/audio`, 'PUT', mp3, T + 9 * 60_000, { 'content-type': 'audio/mpeg', 'content-length': '4' })).status, 200);
    const book = await api('u1', 'GET', `books/${id}`);
    assert.deepEqual(book.chapters.map(c => c.audio), [1, 0]);
    assert.equal((await call(`chapter/${id}/0/audio`, 'PUT', mp3, T + 9 * 60_000, { 'content-type': 'audio/mpeg', 'content-length': '4' })).status, 409);
    // Release hands a chapter back
    assert.equal((await call(`chapter/${id}/1/release`, 'POST', null, T + 11 * 60_000 - 1)).status, 409); // claim had run out
    assert.equal((await call('claim', 'POST', {}, T + 12 * 60_000)).chapters[0].idx, 1);
    assert.equal((await call(`chapter/${id}/1/release`, 'POST', null, T + 12 * 60_000)).status, 200);
    assert.equal((await call('queue', 'GET', null, T + 12 * 60_000)).waiting, 1);
    // Videos: only once the chapter has audio and all of its pictures
    const W = T + 20 * 60_000;
    assert.equal((await call('queue', 'GET', null, W)).videos, 0);
    await env.FILES.put('pic0.jpg', new Uint8Array([9, 9])); await env.FILES.put('pic1.jpg', new Uint8Array([8, 8]));
    await env.DB.batch([['0', 0, 'pic0.jpg'], ['1', 500, null]].map(([n, start, key]) => env.DB.prepare('INSERT INTO scenes (book_id, chapter_idx, n, start_char, file_key, created_by) VALUES (?,?,?,?,?,?)').bind(id, 0, Number(n), start, key, 'u1')));
    assert.equal((await call('queue', 'GET', null, W)).videos, 0); // one picture is still missing
    await env.DB.prepare('UPDATE scenes SET file_key = ? WHERE n = 1').bind('pic1.jpg').run();
    assert.equal((await call('queue', 'GET', null, W)).videos, 1);
    assert.deepEqual((await call('claim-video', 'POST', {}, W)).chapter, { book: id, idx: 0, title: 'C0' });
    assert.equal((await call('claim-video', 'POST', {}, W + 1000)).chapter, null);
    assert.deepEqual((await call(`video/${id}/0/info`, 'GET', null, W + 1000)).scenes, [{ n: 0, start: 0 }, { n: 1, start: 500 }]);
    assert.equal((await call(`video/${id}/1/info`, 'GET', null, W + 1000)).status, 409); // chapter 1 was never claimed
    const pic = await runner(new Request('http://x/api/runner/x'), env, `video/${id}/0/scene/1`, W + 1000);
    assert.equal(pic.status, 200); assert.deepEqual([...new Uint8Array(await pic.arrayBuffer())], [8, 8]);
    assert.equal((await call(`video/${id}/0/video`, 'PUT', mp3, W + 1000, { 'content-type': 'audio/mpeg', 'content-length': '4' })).status, 413);
    assert.equal((await call(`video/${id}/0/video`, 'PUT', mp3, W + 1000, { 'content-type': 'video/mp4', 'content-length': '4' })).status, 200);
    assert.equal((await call('queue', 'GET', null, W + 1000)).videos, 0);
    assert.equal((await api('u1', 'GET', `books/${id}`)).chapters[0].video, 1);
    // Changing the audio or removing the pictures removes the video, so the helper makes a new one
    await api('u1', 'DELETE', `books/${id}/chapters/0/audio`);
    assert.equal((await api('u1', 'GET', `books/${id}`)).chapters[0].video, 0);
    // Switching the helper off stops the queue
    await api('u1', 'PUT', `books/${id}/cloud-audio`, { voice: null });
    assert.equal((await call('queue', 'GET', null, T + 12 * 60_000)).waiting, 0);
    assert.equal((await call('nonsense')).status, 404);
  } finally { await dispose(); }
});
