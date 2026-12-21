import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { handle } from '../src/api.js';
test('upload, share, progress and delete', async () => {
  const { env, dispose } = await getPlatformProxy({ persist: false, remoteBindings: false });
  let aiCalls = 0;
  env.AI = { run: async (model, input) => {
    aiCalls++;
    const asked = input.messages[1].content;
    // The checking pass: answer each question with the letter beside "yes"
    if (input.messages[0].content.startsWith('You check an exam')) return { response: { answers: [...asked.matchAll(/^([ABCD])\. yes$/gm)].map(m => m[1]) } };
    return { response: { summary: 'S', points: ['P'], questions: [1, 2, 3].map(i => ({ point: 1, question: 'Q' + 'abc'[i - 1], quote: 'Words to learn. Words to learn.', correct: 'yes', wrong: ['a', 'b', 'c'], why: 'w' })) } };
  } };
  try {
    // The Node proxy cannot pass a request stream to local R2; real Workers can.
    const r2 = env.FILES;
    env.FILES = { createMultipartUpload: (k, o) => r2.createMultipartUpload(k, o), resumeMultipartUpload: (k, u) => r2.resumeMultipartUpload(k, u), head: k => r2.head(k), list: o => r2.list(o), delete: k => r2.delete(k), get: k => r2.get(k),
      put: async (k, v, o) => r2.put(k, v instanceof ReadableStream ? await new Response(v).arrayBuffer() : v, o) };
    for (const s of fs.readdirSync('migrations').sort().flatMap(f => fs.readFileSync('migrations/' + f, 'utf8').split('\n')).filter(l => /^(CREATE|ALTER)/.test(l))) await env.DB.prepare(s.replace(/;$/, '')).run();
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
    await env.FILES.put(`books/${id}/ch0.txt`, 'Words to learn. Say yes. ' + 'Words to learn. '.repeat(40));
    const made = await call('u2', 'POST', `books/${id}/lessons/0`);
    assert.equal(made.status, 201);
    assert.equal(made.lesson.questions[0].options[made.lesson.questions[0].answer], 'yes');
    assert.equal((await call('u1', 'POST', `books/${id}/lessons/0`)).status, 200);
    assert.equal(aiCalls, 2); // written, then checked
    assert.equal((await call('u2', 'DELETE', `books/${id}/lessons/0`)).status, 403);
    assert.equal((await call('u2', 'POST', `books/${id}/lessons/0?replace=1`)).status, 403);
    await call('u2', 'PUT', `books/${id}/scores/0`, { score: 3, total: 3, best: 100, at: now });
    await call('u2', 'PUT', `books/${id}/scores/0`, { score: 1, total: 3, best: 33, at: now + 1 });
    assert.equal((await call('u2', 'PUT', `books/${id}/scores/p1`, { score: 40, total: 59, best: 68, at: now })).status, 200);
    assert.equal((await call('u2', 'PUT', `books/${id}/scores/p50`, { score: 1, total: 2, best: 50, at: now })).status, 400);
    assert.equal((await call('u2', 'PUT', `books/${id}/scores/final`, { score: 4, total: 3, best: 1, at: now })).status, 400);
    const scored = await call('u2', 'GET', `books/${id}`);
    assert.deepEqual(scored.scores[0], { score: 1, total: 3, best: 100 });
    assert.deepEqual((await call('u1', 'GET', `books/${id}`)).scores, {});
    // Anyone may report a question; only the uploader or an admin decides, and AI questions must be in the book
    const checked = { from: 'ai', question: 'Which words?', options: ['yes', 'no'], answer: 0, quote: 'Words to learn. Words to learn.' };
    const decide = (u, status, question, key = '0123456789abcdef') => call(u, 'PUT', `books/${id}/reviews/${key}`, { status, question, chapter: 0 });
    assert.equal((await decide('u2', 'approved', checked)).status, 403);
    assert.equal((await decide('u2', 'flagged')).status, 200);
    assert.equal((await decide('u1', 'approved', { ...checked, question: 'Fly at 800 feet?' })).status, 400);
    assert.equal((await decide('u1', 'approved', { ...checked, options: ['yes'] })).status, 400);
    assert.equal((await decide('u1', 'approved', checked)).status, 200);
    assert.deepEqual((await call('u2', 'GET', `books/${id}`)).reviews['0123456789abcdef'], { status: 'approved', question: { ...checked, why: '' } });
    await decide('u2', 'flagged');
    assert.equal((await call('u2', 'GET', `books/${id}`)).reviews['0123456789abcdef'].status, 'flagged');
    await decide('u1', 'removed'); await decide('u2', 'flagged');
    assert.equal((await call('u2', 'GET', `books/${id}`)).reviews['0123456789abcdef'].status, 'removed');
    assert.equal((await decide('u1', 'approved', checked, 'nothex')).status, 404);
    // A failed replacement keeps the old lesson and its scores; a good one starts the scores over
    const working = env.AI.run;
    env.AI.run = async () => { throw new Error('down'); };
    assert.equal((await call('u1', 'POST', `books/${id}/lessons/0?replace=1`)).status, 502);
    assert.ok((await call('u2', 'GET', `books/${id}`)).lessons[0] && (await call('u2', 'GET', `books/${id}`)).scores[0]);
    env.AI.run = working;
    assert.equal((await call('u1', 'POST', `books/${id}/lessons/0?replace=1`)).status, 201);
    // Practice test scores do not depend on the lesson
    assert.deepEqual(Object.keys((await call('u2', 'GET', `books/${id}`)).scores), ['p1']);
    await call('u1', 'DELETE', `books/${id}/lessons/0`);
    const listed = (await call('u2', 'GET', 'books?scope=all')).books[0];
    assert.equal(typeof listed.percent, 'number');
    const lessonAI = env.AI.run;
    env.AI.run = async (model, input) => { assert.ok(input.messages[1].content.includes('[1] Words')); return { response: { found: true, answer: 'Because.', sources: [1, 9] } }; };
    const asked = await call('u2', 'POST', `books/${id}/ask`, { question: 'Why?', passages: [{ chapter: 0, start: 0, end: 80 }] });
    assert.deepEqual([asked.status, asked.sources], [200, [1]]);
    assert.equal((await call('u2', 'POST', `books/${id}/ask`, { question: 'Why?', passages: [{ chapter: 0, start: 0, end: 5000 }] })).status, 400);
    env.AI.run = lessonAI;
    await env.DB.prepare('UPDATE ai_use SET count = 80').run();
    assert.equal((await call('u2', 'POST', `books/${id}/ask`, { question: 'Why?', passages: [{ chapter: 0, start: 0, end: 80 }] })).status, 429);
    assert.equal((await call('u1', 'POST', `books/${id}/lessons/0`)).status, 429);
    assert.equal(aiCalls, 4);
    // Story artwork
    assert.equal((await call('u2', 'POST', `books/${id}/art/0`)).status, 400);
    assert.equal((await call('u2', 'PATCH', `books/${id}`, { kind: 'story' })).status, 403);
    assert.equal((await call('u1', 'PATCH', `books/${id}`, { kind: 'story' })).status, 200);
    await env.DB.prepare('UPDATE ai_use SET count = 0').run();
    env.AI.run = async model => (model.includes('flux') ? { image: btoa('JPG') } : { response: 'A quiet road.' });
    assert.equal((await call('u2', 'POST', `books/${id}/art/0`)).status, 201);
    assert.equal(await (await handle(new Request(`http://x/api/books/${id}/art/0`), env, 'u2')).text(), 'JPG');
    assert.deepEqual((await call('u2', 'GET', `books/${id}`)).art, [0]);

    // Slideshow: scenes are planned once, drawn one at a time, and shared
    await env.DB.prepare('UPDATE ai_use SET count = 0').run();
    const long = Array.from({ length: 400 }, (_, i) => `Line ${i} of a long story.`).join(' ');
    await env.FILES.put(`books/${id}/long.txt`, long);
    await env.DB.prepare('INSERT INTO chapters (book_id, idx, title, start_page, end_page, char_count, text_key) VALUES (?,?,?,?,?,?,?)').bind(id, 1, 'Two', 1, 1, long.length, `books/${id}/long.txt`).run();
    await env.DB.prepare('UPDATE books SET chapter_count = 2 WHERE id = ?').bind(id).run();
    assert.equal((await call('u2', 'POST', `books/${id}/scenes/5`)).status, 400);
    const first = await call('u2', 'POST', `books/${id}/scenes/1`);
    assert.equal(first.status, 201); assert.equal(first.drawn, 1); assert.ok(first.total >= 2); assert.equal(first.done, false);
    let step = first; while (!step.done) step = await call('u2', 'POST', `books/${id}/scenes/1`);
    assert.equal(step.drawn, step.total);
    assert.equal((await call('u2', 'POST', `books/${id}/scenes/1`)).done, true);
    const plan = await call('u2', 'GET', `books/${id}/scenes/1`);
    assert.equal(plan.scenes.length, step.total); assert.equal(plan.scenes[0].start, 0); assert.ok(plan.scenes.every(r => r.ready));
    assert.equal(await (await handle(new Request(`http://x/api/books/${id}/scenes/1/0`), env, 'u2')).text(), 'JPG');
    assert.deepEqual((await call('u2', 'GET', `books/${id}`)).scenes[1], { total: step.total, ready: step.total });
    assert.equal((await call('u2', 'DELETE', `books/${id}/scenes/1`)).status, 403);
    assert.equal((await call('u1', 'DELETE', `books/${id}/scenes/1`)).status, 200);
    assert.equal((await call('u2', 'GET', `books/${id}/scenes/1`)).scenes.length, 0);

    // Flowcharts: not for stories; saved with sources found in the chapter; shared
    await env.DB.prepare('UPDATE ai_use SET count = 0').run();
    assert.equal((await call('u2', 'POST', `books/${id}/flows/0`)).status, 400);
    await call('u1', 'PATCH', `books/${id}`, { kind: 'course' });
    const steps = [0, 1, 2].map(i => ({ label: 'Step ' + i, quote: 'Words to learn. Words to learn.' }));
    env.AI.run = async () => ({ response: { found: true, title: 'Learning', steps } });
    assert.equal((await call('u2', 'POST', `books/${id}/flows/0`)).flow, null); // one source repeated is not a process
    const text0 = 'First, open the manual and read it. Second, practise every manoeuvre slowly. Third, sit the knowledge exam when ready. '.repeat(4);
    await env.FILES.put(`books/${id}/ch0.txt`, text0);
    env.AI.run = async () => ({ response: { found: true, title: 'Learning', steps: ['First, open the manual and read it.', 'Second, practise every manoeuvre slowly.', 'Third, sit the knowledge exam when ready.'].map((quote, i) => ({ label: 'Step ' + i, quote })) } });
    const drawn = await call('u2', 'POST', `books/${id}/flows/0`);
    assert.deepEqual([drawn.status, drawn.flow.steps.length, drawn.flow.steps[0].start], [201, 3, 0]);
    assert.equal((await call('u1', 'GET', `books/${id}`)).flows[0].title, 'Learning');
    assert.equal((await call('u2', 'GET', 'books?scope=all')).books[0].flow_count, 1);
    assert.equal((await call('u2', 'DELETE', `books/${id}/flows/0`)).status, 403);
    await env.FILES.put(`books/${id}/ch0.txt`, 'Words to learn. '.repeat(40));

    // Saved scan results
    assert.equal((await call('u1', 'GET', `books/${id}/scan`)).status, 404);
    assert.equal((await call('u2', 'PUT', `books/${id}/scan`, { pages: [] })).status, 403);
    assert.equal((await call('u1', 'PUT', `books/${id}/scan`, { nope: 1 })).status, 400);
    assert.equal((await call('u1', 'PUT', `books/${id}/scan`, { version: 2, pages: [1] })).status, 200);
    assert.deepEqual((await call('u1', 'GET', `books/${id}/scan`)).pages, [1]);

    // Rebuild: chapter 0 splits in two, keeping notes; the unchanged text keeps its audio and artwork
    const same = 'Words to learn. '.repeat(40), rev = 'abcdefgh1';
    await call('u2', 'PUT', `books/${id}/notes/0`, { body: 'keep me', at: Date.now() });
    await call('u2', 'PUT', `books/${id}/progress`, { chapter: 0, position: 0.5, at: Date.now() });
    await env.DB.prepare('UPDATE chapters SET start_page = 1, end_page = 9').run();
    assert.equal((await call('u2', 'PUT', `books/${id}/draft/${rev}/0`, { text: 'New opening' })).status, 403);
    await call('u1', 'PUT', `books/${id}/draft/${rev}/0`, { text: 'New opening' });
    const chapters = [{ title: 'Opening', startPage: 1, endPage: 2, chars: 11 }, { title: 'Rest', startPage: 3, endPage: 9, chars: same.length }];
    assert.equal((await call('u1', 'POST', `books/${id}/rebuild`, { rev, chapters })).status, 400); // second chapter not staged
    await call('u1', 'PUT', `books/${id}/draft/${rev}/1`, { text: same });
    assert.equal((await call('u1', 'POST', `books/${id}/rebuild`, { rev, chapters })).status, 200);
    const rebuilt = await call('u2', 'GET', `books/${id}`);
    assert.deepEqual([rebuilt.revision, rebuilt.chapters.map(c => c.audio), rebuilt.art, rebuilt.notes, rebuilt.progress.chapter_idx], [1, [0, 1], [1], { 1: 'keep me' }, 1]);
    assert.equal((await call('u2', 'GET', `books/${id}/chapters/0`)).text, 'New opening');
    assert.deepEqual(Object.keys(rebuilt.flows), ['1']); // follows its unchanged chapter
    assert.equal((await call('u1', 'DELETE', `books/${id}/flows/1`)).status, 200);
    assert.deepEqual((await call('u2', 'GET', `books/${id}`)).flows, {});
    assert.equal(await (await handle(new Request(`http://x/api/books/${id}/chapters/1/audio`), env, 'u2')).text(), 'ID3');
    assert.equal(await (await handle(new Request(`http://x/api/books/${id}/pdf`), env, 'u2')).text(), '%PDF');
    assert.equal((await call('u2', 'PUT', `books/${id}/progress`, { chapter: 0, position: 0.1, at: Date.now() })).status, 400);
    await call('u2', 'PUT', `books/${id}/notes/1`, { body: 'typed offline', at: Date.now() });
    assert.equal((await call('u2', 'GET', `books/${id}`)).notes[1], 'keep me\n\ntyped offline');
    // A large file arrives in pieces and only counts once the last request finishes it
    const send = (user, method, query, body, headers) => call(user, method, `books/${id}/chapters/1/audio${query}`, body, headers);
    assert.equal((await send('u3', 'POST', '')).status, 409);
    const begun = await send('u1', 'POST', '');
    const target = `?upload=${encodeURIComponent(begun.upload)}&file=${begun.file}`, piece = 'a'.repeat(5 * 1024 * 1024);
    const parts = [];
    for (const [i, body] of [piece, 'end'].entries()) {
      const r = await send('u1', 'PUT', `${target}&part=${i + 1}`, body, { ...audio, 'content-length': String(body.length) });
      assert.equal(r.status, 200); parts.push({ partNumber: r.partNumber, etag: r.etag });
    }
    assert.equal((await send('u1', 'PUT', `${target}&part=20`, 'x', audio)).status, 413);
    assert.equal((await send('u1', 'PUT', `?upload=${encodeURIComponent(begun.upload)}&file=../x&part=1`, 'x', audio)).status, 400);
    assert.equal((await send('u3', 'POST', target, { parts })).status, 409);
    assert.equal((await send('u1', 'POST', target, { parts })).status, 200);
    const whole = await handle(new Request(`http://x/api/books/${id}/chapters/1/audio`), env, 'u3');
    assert.equal((await whole.text()).length, piece.length + 3);
    assert.equal((await env.FILES.list({ prefix: `books/${id}/audio/` })).objects.length, 1); // the old file is gone
    assert.equal((await call('u1', 'DELETE', `books/${id}/chapters/1/audio`)).status, 200);
    assert.equal((await call('u2', 'PUT', `books/${id}/chapters/1/audio`, 'ID3', audio)).status, 200);
    assert.equal((await call('u2', 'DELETE', `books/${id}`)).status, 403);
    assert.equal((await call('u1', 'DELETE', `books/${id}`)).status, 200);
    assert.equal((await env.FILES.list()).objects.length, 0);
  } finally { await dispose(); }
});
