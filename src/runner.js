// The cloud helper: a program on a free GitHub runner asks for chapters, makes the audio and uploads it.
// It signs in with a long random token (only a fingerprint of it is kept here), never with a person's login.
import { receive } from './upload.js';
const MAX_AUDIO = 95 * 1024 * 1024, LEASE = 10 * 60 * 1000;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
export const fingerprint = async token => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map(b => b.toString(16).padStart(2, '0')).join('');

/** True when the request carries a token that has been issued and not removed. */
export async function allowed(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (token.length < 32) return false;
  return !!(await env.DB.prepare('SELECT 1 FROM runner_tokens WHERE hash = ?').bind(await fingerprint(token)).first());
}

const WAITING = `b.status = 'ready' AND b.cloud_voice IS NOT NULL AND c.audio_status != 'ready' AND (c.claimed_at IS NULL OR c.claimed_at < ?)`;

export async function runner(req, env, path, now = Date.now()) {
  const db = env.DB, m = req.method;
  if (path === 'queue' && m === 'GET') {
    const r = await db.prepare(`SELECT COUNT(*) AS n FROM chapters c JOIN books b ON b.id = c.book_id WHERE ${WAITING}`).bind(now - LEASE).first();
    return json({ waiting: r.n });
  }
  if (path === 'claim' && m === 'POST') {
    const { limit } = await req.json().catch(() => ({}));
    const n = Math.min(Math.max(Number.isInteger(limit) ? limit : 1, 1), 3);
    // Oldest book first, chapters in order, so a book can be listened to from the start while the rest is made
    const { results } = await db.prepare(`UPDATE chapters SET claimed_at = ? WHERE rowid IN (
        SELECT c.rowid FROM chapters c JOIN books b ON b.id = c.book_id WHERE ${WAITING} ORDER BY b.created_at, c.book_id, c.idx LIMIT ?)
      RETURNING book_id, idx, title`).bind(now, now - LEASE, n).all();
    const voices = new Map();
    for (const r of results) if (!voices.has(r.book_id)) voices.set(r.book_id, (await db.prepare('SELECT cloud_voice FROM books WHERE id = ?').bind(r.book_id).first()).cloud_voice);
    return json({ chapters: results.map(r => ({ book: r.book_id, idx: r.idx, title: r.title, voice: voices.get(r.book_id) })) });
  }
  const one = path.match(/^chapter\/([0-9a-f-]{36})\/(\d{1,3})(\/audio|\/beat|\/release)?$/);
  if (!one) return json({ error: 'Not found' }, 404);
  const [, book, idx, part] = one;
  const row = await db.prepare('SELECT c.text_key, c.audio_key, c.claimed_at FROM chapters c WHERE c.book_id = ? AND c.idx = ?').bind(book, Number(idx)).first();
  if (!row) return json({ error: 'Not found' }, 404);
  if (!row.claimed_at || row.claimed_at < now - LEASE) return json({ error: 'This chapter is not claimed' }, 409);
  if (!part && m === 'GET') {
    const o = await env.FILES.get(row.text_key);
    return o ? json({ text: await o.text() }) : json({ error: 'Not found' }, 404);
  }
  if (part === '/beat' && m === 'POST') {
    await db.prepare('UPDATE chapters SET claimed_at = ? WHERE book_id = ? AND idx = ?').bind(now, book, Number(idx)).run();
    return json({ ok: true });
  }
  if (part === '/release' && m === 'POST') {
    await db.prepare('UPDATE chapters SET claimed_at = NULL WHERE book_id = ? AND idx = ?').bind(book, Number(idx)).run();
    return json({ ok: true });
  }
  if (part === '/audio' && m === 'PUT') {
    if (row.audio_key) return json({ error: 'This chapter already has audio' }, 409);
    if (req.headers.get('content-type') !== 'audio/mpeg') return json({ error: 'Audio must be an MP3' }, 413);
    const got = await receive(req, env.FILES, file => `books/${book}/audio/${file}.mp3`, 'audio/mpeg', MAX_AUDIO, 'Audio must be an MP3 under 95 MB');
    if (got.reply) return got.reply;
    await db.prepare("UPDATE chapters SET audio_key = ?, audio_status = 'ready', claimed_at = NULL WHERE book_id = ? AND idx = ?").bind(got.key, book, Number(idx)).run();
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}
