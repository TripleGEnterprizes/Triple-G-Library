import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { handle } from '../src/api.js';
test('upload, share, progress and delete', async () => {
  const { env, dispose } = await getPlatformProxy({ persist: false, remoteBindings: false });
  let aiCalls = 0;
  env.AI = { run: async () => { aiCalls++; return { response: { summary: 'S', points: ['P'], questions: [1, 2, 3].map(i => ({ question: 'Q' + i, correct: 'yes', wrong: ['a', 'b', 'c'], why: 'w' })) } }; } };
  try {
    // The Node proxy cannot pass a request stream to local R2; real Workers can.
    const r2 = env.FILES;
    env.FILES = { list: o => r2.list(o), delete: k => r2.delete(k), get: k => r2.get(k),
      put: async (k, v, o) => r2.put(k, v instanceof ReadableStream ? await new Response(v).arrayBuffer() : v, o) };
    for (const s of fs.readdirSync('migrations').sort().flatMap(f => fs.readFileSync('migrations/' + f, 'utf8').split('\n')).filter(l => l.startsWith('CREATE'))) await env.DB.prepare(s.replace(/;$/, '')).run();
    const call = async (user, method, path, body, headers) => {
      const r = await handle(new Request('http://x/api/' + path, { method, headers, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) }), env, user);
      return { status: r.status, ...(await r.json()) };
    };
    const hash = 'a'.repeat(64);
    const { id } = await call('u1', 'POST', 'books', { title: 'T', fileHash: hash });
    assert.equal((await call('u2', 'GET', `books/${id}`)).status, 404);
    assert.equal((await call('u1', 'PUT', `books/${id}/pdf`, '%PDF', { 'content-length': '4' })).status, 200);
    assert.equal((await call('u1', 'POST', `books/${id}/finish`, { count: 1 })).status, 400);
    assert.equal((await call('u1', 'PUT', `books/${id}/chapters/0`, { title: 'One', text: 'Hello', side: 'Quote' })).status, 200);
    assert.equal((await call('u1', 'POST', `books/${id}/finish`, { count: 1 })).status, 200);
    assert.equal((await call('u2', 'GET', 'books?scope=all')).books.length, 1);
    assert.equal((await call('u2', 'GET', 'books?scope=mine')).books.length, 0);
    const got = await call('u2', 'GET', `books/${id}/chapters/0`);
    assert.deepEqual([got.text, got.side], ['Hello', 'Quote']);
    assert.equal((await call('u2', 'POST', 'books', { title: 'T', fileHash: hash })).status, 409);
    assert.equal((await call('u2', 'PUT', `books/${id}/chapters/0`, { text: 'x' })).status, 403);
    const now = Date.now();
    await call('u2', 'PUT', `books/${id}/progress`, { chapter: 0, position: 0.8, at: now });
    await call('u2', 'PUT', `books/${id}/progress`, { chapter: 0, position: 0.1, at: now - 1000 });
    assert.equal((await call('u2', 'GET', `books/${id}`)).progress.position, 0.8);
    assert.equal((await call('u1', 'GET', `books/${id}`)).progress, null);
    const audio = { 'content-type': 'audio/mpeg', 'content-length': '3' };
    assert.equal((await call('u2', 'PUT', `books/${id}/chapters/0/audio`, 'ID3', audio)).status, 200);
    assert.equal((await call('u3', 'PUT', `books/${id}/chapters/0/audio`, 'ID3', audio)).status, 409);
    assert.equal((await call('u1', 'GET', `books/${id}`)).chapters[0].audio, 1);
    const mp3 = await handle(new Request(`http://x/api/books/${id}/chapters/0/audio`), env, 'u3');
    assert.equal(await mp3.text(), 'ID3');
    assert.equal((await call('u3', 'DELETE', `books/${id}/chapters/0/audio`)).status, 403);
    assert.equal((await call('u1', 'DELETE', `books/${id}/chapters/0/audio`)).status, 200);
    assert.equal((await call('u2', 'PUT', `books/${id}/chapters/0/audio`, 'ID3', audio)).status, 200);
    await call('u2', 'PUT', `books/${id}/listening`, { chapter: 0, position: 0.4, at: now });
    await call('u2', 'PUT', `books/${id}/progress`, { chapter: 0, position: 0.9, at: now });
    assert.equal((await call('u2', 'GET', `books/${id}`)).listening.position, 0.4);
    assert.equal((await call('u2', 'PUT', `books/${id}/notes/0`, { body: 'mine', at: now })).status, 200);
    await call('u2', 'PUT', `books/${id}/notes/0`, { body: 'stale', at: now - 5000 });
    await call('u2', 'PUT', `books/${id}/done/0`);
    const mine = await call('u2', 'GET', `books/${id}`);
    assert.deepEqual([mine.notes[0], mine.done], ['mine', [0]]);
    const other = await call('u1', 'GET', `books/${id}`);
    assert.deepEqual([other.notes, other.done], [{}, []]);
    assert.equal((await call('u2', 'PUT', `books/${id}/notes/9`, { body: 'x', at: now })).status, 400);
    await call('u2', 'DELETE', `books/${id}/done/0`);
    assert.deepEqual((await call('u2', 'GET', `books/${id}`)).done, []);
    assert.equal((await call('u2', 'POST', `books/${id}/lessons/0`)).status, 400); // not a course
    await env.DB.prepare("UPDATE books SET kind = 'course'").run();
    assert.equal((await call('u2', 'POST', `books/${id}/lessons/0`)).status, 400); // too short
    await env.FILES.put(`books/${id}/ch0.txt`, 'Words to learn. '.repeat(40));
    const made = await call('u2', 'POST', `books/${id}/lessons/0`);
    assert.equal(made.status, 201);
    assert.equal(made.lesson.questions[0].options[made.lesson.questions[0].answer], 'yes');
    assert.equal((await call('u1', 'POST', `books/${id}/lessons/0`)).status, 200);
    assert.equal(aiCalls, 1);
    assert.equal((await call('u2', 'DELETE', `books/${id}/lessons/0`)).status, 403);
    await call('u2', 'PUT', `books/${id}/scores/0`, { score: 3, total: 3, best: 100, at: now });
    await call('u2', 'PUT', `books/${id}/scores/0`, { score: 1, total: 3, best: 33, at: now + 1 });
    assert.equal((await call('u2', 'PUT', `books/${id}/scores/final`, { score: 4, total: 3, best: 1, at: now })).status, 400);
    const scored = await call('u2', 'GET', `books/${id}`);
    assert.deepEqual(scored.scores[0], { score: 1, total: 3, best: 100 });
    assert.deepEqual((await call('u1', 'GET', `books/${id}`)).scores, {});
    await call('u1', 'DELETE', `books/${id}/lessons/0`);
    await env.DB.prepare('UPDATE ai_use SET count = 20').run();
    assert.equal((await call('u1', 'POST', `books/${id}/lessons/0`)).status, 429);
    assert.equal(aiCalls, 1);
    assert.equal((await call('u2', 'DELETE', `books/${id}`)).status, 403);
    assert.equal((await call('u1', 'DELETE', `books/${id}`)).status, 200);
    assert.equal((await env.FILES.list()).objects.length, 0);
  } finally { await dispose(); }
});
