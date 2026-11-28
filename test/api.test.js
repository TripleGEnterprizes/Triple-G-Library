import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { handle } from '../src/api.js';
test('upload, share, progress and delete', async () => {
  const { env, dispose } = await getPlatformProxy({ persist: false });
  try {
    // The Node proxy cannot pass a request stream to local R2; real Workers can.
    const r2 = env.FILES;
    env.FILES = { list: o => r2.list(o), delete: k => r2.delete(k), get: k => r2.get(k),
      put: async (k, v, o) => r2.put(k, v instanceof ReadableStream ? await new Response(v).arrayBuffer() : v, o) };
    for (const s of fs.readFileSync('migrations/0001_init.sql', 'utf8').split('\n').filter(l => l.startsWith('CREATE'))) await env.DB.prepare(s.replace(/;$/, '')).run();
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
    assert.equal((await call('u2', 'DELETE', `books/${id}`)).status, 403);
    assert.equal((await call('u1', 'DELETE', `books/${id}`)).status, 200);
    assert.equal((await env.FILES.list()).objects.length, 0);
  } finally { await dispose(); }
});
