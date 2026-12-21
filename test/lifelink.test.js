import test from 'node:test'; import assert from 'node:assert/strict';
import { readingKind, lifeEvent, sendToLife } from '../src/lifelink.js';
const NOW = Date.parse('2026-12-20T18:00:00Z'), book = { id: 'abcdef1234567890', title: 'The 48 Laws of Power' };
const log = { minutes: 22.4, date: '2026-12-20', at: NOW - 1000 };
test('a Bible names the chapter read, so one big Bible still shows which book', () => {
  const ev = lifeEvent({ ...book, title: 'Bible (KJV)' }, 1189, log, NOW, 'Revelation 22');
  assert.equal(ev.title, 'Bible (KJV)'); assert.equal(ev.label, 'Revelation 22'); assert.match(ev.group, /^lib-abcdef12-2026-12-20$/);
  assert.equal(ev.kind, 'bible');
});
test('a Bible is told apart by its title; everything else is Reading', () => {
  assert.equal(readingKind('Holy Bible (KJV)'), 'bible');
  assert.equal(readingKind('The Bible'), 'bible');
  assert.equal(readingKind('The 48 Laws of Power'), 'reading');
  assert.equal(readingKind('Bibliography of Birds'), 'reading');
});
test('the event holds only a reference number, book title, kind, date, minutes and one chapter', () => {
  const ev = lifeEvent(book, 3, log, NOW);
  assert.deepEqual(ev, { sessionId: 'lib-abcdef12-3-' + log.at, title: 'The 48 Laws of Power', group: 'lib-abcdef12-2026-12-20', kind: 'reading', date: '2026-12-20', minutes: 22, chapters: 1 });
  assert.equal(lifeEvent({ ...book, title: 'Holy Bible' }, 0, log, NOW).kind, 'bible');
});
test('bad or old logs make no event', () => {
  for (const bad of [{ ...log, minutes: 0 }, { ...log, minutes: 601 }, { ...log, minutes: 'x' }, { ...log, date: '2026-02-31' }, { ...log, date: '2026-12-01' }, { ...log, date: '2027-01-30' }, { ...log, at: NOW + 3600000 }, { ...log, at: 1.5 }, null])
    assert.equal(lifeEvent(book, 1, bad, NOW), null);
  assert.equal(lifeEvent(book, -1, log, NOW), null);
  assert.equal(lifeEvent(book, 1.5, log, NOW), null);
});
const env = { LIFE_LINK_URL: 'https://x.supabase.co/functions/v1/checkins/', LIFE_LINK_KEY: 'k', LIFE_LINK_USER: 'owner' };
const ev = lifeEvent(book, 1, log, NOW);
test('nothing is sent unless it is set up and the reader is the owner', async () => {
  let calls = 0; const f = async () => { calls++; return new Response('{}'); };
  assert.equal(await sendToLife({}, 'owner', ev, f), 'skipped');
  assert.equal(await sendToLife({ ...env, LIFE_LINK_KEY: '' }, 'owner', ev, f), 'skipped');
  assert.equal(await sendToLife({ ...env, LIFE_LINK_USER: '' }, '', ev, f), 'skipped');
  assert.equal(await sendToLife(env, 'someone-else', ev, f), 'skipped');
  assert.equal(await sendToLife(env, 'owner', null, f), 'skipped');
  assert.equal(calls, 0);
});
test('the owner sends to Life with the key in a header, never in the body', async () => {
  let seen;
  const r = await sendToLife(env, 'owner', ev, async (url, o) => { seen = { url, o }; return new Response('{}', { status: 201 }); });
  assert.equal(r, 'sent');
  assert.equal(seen.url, 'https://x.supabase.co/functions/v1/checkins/library/checkin');
  assert.equal(seen.o.headers['x-library-key'], 'k');
  assert.ok(!seen.o.body.includes('"k"') && !seen.o.body.includes('owner'));
});
test('server trouble retries later, a refusal is dropped', async () => {
  assert.equal(await sendToLife(env, 'owner', ev, async () => new Response('', { status: 503 })), 'retry');
  assert.equal(await sendToLife(env, 'owner', ev, async () => new Response('', { status: 429 })), 'retry');
  assert.equal(await sendToLife(env, 'owner', ev, async () => { throw new Error('net'); }), 'retry');
  assert.equal(await sendToLife(env, 'owner', ev, async () => new Response('', { status: 401 })), 'skipped');
  assert.equal(await sendToLife(env, 'owner', ev, async () => new Response('', { status: 404 })), 'skipped');
});
