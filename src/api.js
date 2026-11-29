import { writeLesson, DAILY_UNITS, LESSON_COST, QUESTION_COST } from './lessons.js';
import { answer } from './ask.js';
import { percent } from '../public/percent.js';
export const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const MAX_PDF = 95 * 1024 * 1024, MAX_AUDIO = 95 * 1024 * 1024, MAX_TEXT = 2_000_000, MAX_CHAPTERS = 300;
const isAdmin = (env, u) => (env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).includes(u);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = v => Number.isInteger(v) && v >= 0;
const LATER = 'Try again after midnight UTC.';
/** Counts the cost before calling the AI, so the daily budget cannot be passed. */
const spend = (db, cost) => db.prepare(`INSERT INTO ai_use (day, count) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET count = count + excluded.count WHERE count + excluded.count <= ${DAILY_UNITS} RETURNING count`)
  .bind(new Date().toISOString().slice(0, 10), cost).first();

export async function handle(req, env, user) {
  const url = new URL(req.url), p = url.pathname.split('/').filter(Boolean).slice(1), m = req.method;
  const db = env.DB;
  if (p[0] !== 'books') return json({ error: 'Not found' }, 404);
  const [, id, sub, n, part] = p;

  if (!id && m === 'GET') {
    const mine = url.searchParams.get('scope') === 'mine';
    const { results } = await db.prepare(
      `SELECT b.id, b.title, b.author, b.kind, b.chapter_count, b.owner_id = ?1 AS owned,
              s.user_id IS NOT NULL AS saved, p.chapter_idx, p.position
       FROM books b
       LEFT JOIN shelf s ON s.book_id = b.id AND s.user_id = ?1
       LEFT JOIN progress p ON p.book_id = b.id AND p.user_id = ?1
       WHERE (b.status = 'ready' OR b.owner_id = ?1) ${mine ? 'AND (b.owner_id = ?1 OR s.user_id IS NOT NULL)' : ''}
       ORDER BY b.title COLLATE NOCASE`).bind(user).all();
    const [chapters, done] = await db.batch([
      db.prepare('SELECT book_id, idx, title, char_count FROM chapters'),
      db.prepare('SELECT book_id, chapter_idx FROM done WHERE user_id = ?').bind(user),
    ]);
    return json({ books: results.map(b => ({ ...b, canDelete: !!b.owned || isAdmin(env, user),
      percent: percent({ kind: b.kind, chapters: chapters.results.filter(c => c.book_id === b.id), done: done.results.filter(d => d.book_id === b.id).map(d => d.chapter_idx),
        progress: b.chapter_idx == null ? null : b }) })) });
  }

  // Start (or restart) an upload
  if (!id && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const title = str(b.title, 200), hash = str(b.fileHash, 64);
    if (!title || !/^[a-f0-9]{64}$/.test(hash)) return json({ error: 'Title and file are required' }, 400);
    const old = await db.prepare('SELECT id, owner_id, status FROM books WHERE file_hash = ?').bind(hash).first();
    if (old) {
      if (old.status === 'uploading' && old.owner_id === user) return json({ id: old.id });
      return json({ error: 'This book is already in the library', id: old.id }, 409);
    }
    const bid = crypto.randomUUID();
    await db.batch([
      db.prepare('INSERT INTO books (id, owner_id, title, author, kind, file_hash) VALUES (?,?,?,?,?,?)')
        .bind(bid, user, title, str(b.author, 200) || null, b.kind === 'course' ? 'course' : 'book', hash),
      db.prepare('INSERT INTO shelf (user_id, book_id) VALUES (?,?)').bind(user, bid),
    ]);
    return json({ id: bid }, 201);
  }

  const book = id && await db.prepare('SELECT * FROM books WHERE id = ?').bind(id).first();
  if (!book || (book.status !== 'ready' && book.owner_id !== user && !isAdmin(env, user))) return json({ error: 'Not found' }, 404);
  const uploading = book.owner_id === user && book.status === 'uploading';

  if (!sub && m === 'GET') {
    const [ch, pr, notes, done, lessons, scores, heard] = await db.batch([
      db.prepare("SELECT idx, title, start_page, end_page, char_count, audio_status = 'ready' AS audio FROM chapters WHERE book_id = ? ORDER BY idx").bind(id),
      db.prepare('SELECT chapter_idx, position, updated_at FROM progress WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx, body FROM notes WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx FROM done WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx, data FROM lessons WHERE book_id = ?').bind(id),
      db.prepare('SELECT quiz, score, total, best FROM scores WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx, position, updated_at FROM listening WHERE book_id = ? AND user_id = ?').bind(id, user),
    ]);
    return json({ id, title: book.title, author: book.author, kind: book.kind, canDelete: book.owner_id === user || isAdmin(env, user), chapters: ch.results, progress: pr.results[0] || null, listening: heard.results[0] || null,
      notes: Object.fromEntries(notes.results.map(n => [n.chapter_idx, n.body])), done: done.results.map(d => d.chapter_idx),
      lessons: Object.fromEntries(lessons.results.map(l => [l.chapter_idx, JSON.parse(l.data)])),
      scores: Object.fromEntries(scores.results.map(({ quiz, ...s }) => [quiz, s])) });
  }
  if (!sub && m === 'DELETE') {
    if (book.owner_id !== user && !isAdmin(env, user)) return json({ error: 'Only the uploader or an admin can delete' }, 403);
    let cursor;
    do {
      const list = await env.FILES.list({ prefix: `books/${id}/`, cursor });
      if (list.objects.length) await env.FILES.delete(list.objects.map(o => o.key));
      cursor = list.truncated ? list.cursor : undefined;
    } while (cursor);
    await db.batch(['chapters', 'shelf', 'progress', 'notes', 'done', 'lessons', 'scores', 'listening'].map(t => db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).bind(id))
      .concat(db.prepare('DELETE FROM books WHERE id = ?').bind(id)));
    return json({ ok: true });
  }

  if (sub === 'pdf' && m === 'PUT') {
    if (!uploading) return json({ error: 'Not allowed' }, 403);
    const size = Number(req.headers.get('content-length'));
    if (!size || size > MAX_PDF) return json({ error: 'PDF must be under 95 MB' }, 413);
    await env.FILES.put(`books/${id}/original.pdf`, req.body, { httpMetadata: { contentType: 'application/pdf' } });
    return json({ ok: true });
  }

  if (sub === 'chapters' && n !== undefined) {
    const idx = Number(n);
    if (!int(idx) || idx >= MAX_CHAPTERS) return json({ error: 'Bad chapter' }, 400);
    const key = `books/${id}/ch${idx}.txt`;
    // Audio is shared: the first person to make it saves it for everyone
    if (part === 'audio') {
      const row = await db.prepare('SELECT audio_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
      if (!row) return json({ error: 'Not found' }, 404);
      const mp3 = `books/${id}/ch${idx}.mp3`, manager = book.owner_id === user || isAdmin(env, user);
      if (m === 'GET') {
        const o = row.audio_key && await env.FILES.get(row.audio_key);
        if (!o) return json({ error: 'No audio yet' }, 404);
        return new Response(o.body, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, no-store' } });
      }
      if (m === 'PUT') {
        if (book.status !== 'ready') return json({ error: 'Not allowed' }, 403);
        if (row.audio_key && !manager) return json({ error: 'This chapter already has audio' }, 409);
        const size = Number(req.headers.get('content-length'));
        if (req.headers.get('content-type') !== 'audio/mpeg' || !size || size > MAX_AUDIO) return json({ error: 'Audio must be an MP3 under 95 MB' }, 413);
        await env.FILES.put(mp3, req.body, { httpMetadata: { contentType: 'audio/mpeg' } });
        await db.prepare("UPDATE chapters SET audio_key = ?, audio_status = 'ready' WHERE book_id = ? AND idx = ?").bind(mp3, id, idx).run();
        return json({ ok: true });
      }
      if (m === 'DELETE') {
        if (!manager) return json({ error: 'Only the uploader or an admin can delete audio' }, 403);
        await env.FILES.delete(mp3);
        await db.prepare("UPDATE chapters SET audio_key = NULL, audio_status = 'none' WHERE book_id = ? AND idx = ?").bind(id, idx).run();
        return json({ ok: true });
      }
      return json({ error: 'Not found' }, 404);
    }
    if (part) return json({ error: 'Not found' }, 404);
    if (m === 'PUT') {
      if (!uploading) return json({ error: 'Not allowed' }, 403);
      const b = await req.json().catch(() => ({}));
      const text = typeof b.text === 'string' ? b.text : '';
      if (!text.trim() || text.length > MAX_TEXT) return json({ error: 'Chapter is empty or too long' }, 400);
      const side = typeof b.side === 'string' ? b.side : '';
      if (side.length > MAX_TEXT) return json({ error: 'Side notes are too long' }, 400);
      await env.FILES.put(key, text);
      const sideKey = `books/${id}/ch${idx}.side.txt`;
      if (side.trim()) await env.FILES.put(sideKey, side); else await env.FILES.delete(sideKey);
      await db.prepare('INSERT OR REPLACE INTO chapters (book_id, idx, title, start_page, end_page, char_count, text_key) VALUES (?,?,?,?,?,?,?)')
        .bind(id, idx, str(b.title, 200) || `Chapter ${idx + 1}`, b.startPage ?? null, b.endPage ?? null, text.length, key).run();
      return json({ ok: true });
    }
    if (m === 'GET') {
      const o = await env.FILES.get(key);
      if (!o) return json({ error: 'Not found' }, 404);
      const s = await env.FILES.get(`books/${id}/ch${idx}.side.txt`);
      return json({ text: await o.text(), side: s ? await s.text() : '' });
    }
  }

  if (sub === 'finish' && m === 'POST') {
    if (!uploading) return json({ error: 'Not allowed' }, 403);
    const { count } = await req.json().catch(() => ({}));
    const have = await db.prepare('SELECT COUNT(*) AS c FROM chapters WHERE book_id = ? AND idx < ?').bind(id, count ?? 0).first();
    if (!count || have.c !== count) return json({ error: 'Some chapters are missing' }, 400);
    await db.batch([
      db.prepare('DELETE FROM chapters WHERE book_id = ? AND idx >= ?').bind(id, count),
      db.prepare("UPDATE books SET status = 'ready', chapter_count = ? WHERE id = ?").bind(count, id),
    ]);
    return json({ ok: true });
  }

  if (sub === 'shelf' && (m === 'PUT' || m === 'DELETE')) {
    await db.prepare(m === 'PUT' ? 'INSERT OR IGNORE INTO shelf (user_id, book_id) VALUES (?,?)' : 'DELETE FROM shelf WHERE user_id = ? AND book_id = ?')
      .bind(user, id).run();
    return json({ ok: true });
  }

  // Private to each reader: one note per chapter, and completed course modules
  if ((sub === 'notes' || sub === 'done') && !part) {
    const idx = Number(n);
    if (n === undefined || !int(idx) || idx >= book.chapter_count) return json({ error: 'Bad chapter' }, 400);
    if (sub === 'done' && (m === 'PUT' || m === 'DELETE')) {
      await db.prepare(m === 'PUT' ? 'INSERT OR IGNORE INTO done (user_id, book_id, chapter_idx) VALUES (?,?,?)' : 'DELETE FROM done WHERE user_id = ? AND book_id = ? AND chapter_idx = ?')
        .bind(user, id, idx).run();
      return json({ ok: true });
    }
    if (sub === 'notes' && m === 'PUT') {
      const b = await req.json().catch(() => ({}));
      if (typeof b.body !== 'string' || b.body.length > 20000 || !int(b.at)) return json({ error: 'Bad note' }, 400);
      await db.prepare(`INSERT INTO notes (id, user_id, book_id, chapter_idx, body, updated_at) VALUES (?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at WHERE excluded.updated_at >= notes.updated_at`)
        .bind(`${user}:${id}:${idx}`, user, id, idx, b.body, Math.min(b.at, Date.now())).run();
      return json({ ok: true });
    }
  }

  // Lessons are shared: written once, then the same for everyone
  if (sub === 'lessons' && !part && (m === 'POST' || m === 'DELETE')) {
    const idx = Number(n), manager = book.owner_id === user || isAdmin(env, user);
    if (n === undefined || !int(idx) || idx >= book.chapter_count) return json({ error: 'Bad chapter' }, 400);
    if (m === 'DELETE') {
      if (!manager) return json({ error: 'Only the uploader or an admin can replace a lesson' }, 403);
      await db.prepare('DELETE FROM lessons WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).run();
      return json({ ok: true });
    }
    if (book.status !== 'ready' || book.kind !== 'course') return json({ error: 'Lessons are for courses' }, 400);
    const saved = () => db.prepare('SELECT data FROM lessons WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).first();
    const old = await saved();
    if (old) return json({ lesson: JSON.parse(old.data) });
    const chapter = await db.prepare('SELECT title FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
    const file = chapter && await env.FILES.get(`books/${id}/ch${idx}.txt`);
    if (!file) return json({ error: 'Not found' }, 404);
    const body = await file.text();
    if (body.trim().length < 300) return json({ error: 'This module is too short for a lesson' }, 400);
    if (!await spend(db, LESSON_COST)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
    let lesson;
    try { lesson = await writeLesson(env.AI, chapter.title, body); }
    catch (e) { console.error(e); return json({ error: `The AI could not write this lesson. Try again; if it keeps failing, today's free allowance may be used up. ${LATER}` }, 502); }
    if (!lesson) return json({ error: 'The AI returned an unusable lesson. Try again.' }, 502);
    await db.prepare('INSERT OR IGNORE INTO lessons (book_id, chapter_idx, data, created_by, created_at) VALUES (?,?,?,?,?)')
      .bind(id, idx, JSON.stringify(lesson), user, Date.now()).run();
    return json({ lesson: JSON.parse((await saved()).data) }, 201);
  }

  // Questions are answered from passages the reader's device picked; the text is re-read here
  if (sub === 'ask' && n === undefined && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const question = str(b.question, 500), picked = Array.isArray(b.passages) ? b.passages : [];
    const sound = p => int(p?.chapter) && p.chapter < book.chapter_count && int(p.start) && int(p.end) && p.end > p.start && p.end - p.start <= 1500;
    if (book.status !== 'ready' || !question || !picked.length || picked.length > 6 || !picked.every(sound)) return json({ error: 'Bad question' }, 400);
    const texts = new Map();
    for (const i of new Set(picked.map(p => p.chapter))) texts.set(i, await (await env.FILES.get(`books/${id}/ch${i}.txt`))?.text() || '');
    const parts = picked.map(p => texts.get(p.chapter).slice(p.start, p.end));
    if (parts.some(t => !t.trim())) return json({ error: 'The book changed. Open it again.' }, 400);
    if (!await spend(db, QUESTION_COST)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
    let reply;
    try { reply = await answer(env.AI, question, parts); }
    catch (e) { console.error(e); return json({ error: `The AI could not answer. Try again; if it keeps failing, today's free allowance may be used up. ${LATER}` }, 502); }
    return reply ? json(reply) : json({ error: 'The AI returned an unusable answer. Try again.' }, 502);
  }

  // Private scores: one per module quiz, plus "final" for the course test
  if (sub === 'scores' && !part && m === 'PUT') {
    const b = await req.json().catch(() => ({}));
    const known = n === 'final' || (/^\d{1,3}$/.test(n || '') && Number(n) < book.chapter_count);
    if (!known || !int(b.score) || !int(b.total) || !b.total || b.total > 100 || b.score > b.total || !int(b.best) || b.best > 100 || !int(b.at))
      return json({ error: 'Bad score' }, 400);
    await db.prepare(`INSERT INTO scores (user_id, book_id, quiz, score, total, best, updated_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(user_id, book_id, quiz) DO UPDATE SET best = max(best, excluded.best),
        score = CASE WHEN excluded.updated_at >= updated_at THEN excluded.score ELSE score END,
        total = CASE WHEN excluded.updated_at >= updated_at THEN excluded.total ELSE total END,
        updated_at = max(updated_at, excluded.updated_at)`)
      .bind(user, id, n, b.score, b.total, Math.max(b.best, Math.round(b.score / b.total * 100)), Math.min(b.at, Date.now())).run();
    return json({ ok: true });
  }

  // The listening place is kept apart from the reading place, so scrolling never moves the audio
  if (sub === 'listening' && m === 'PUT') {
    const b = await req.json().catch(() => ({}));
    if (!int(b.chapter) || b.chapter >= book.chapter_count || !(b.position >= 0 && b.position <= 1) || !int(b.at))
      return json({ error: 'Bad progress' }, 400);
    await db.prepare(`INSERT INTO listening (user_id, book_id, chapter_idx, position, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(user_id, book_id) DO UPDATE SET chapter_idx = excluded.chapter_idx, position = excluded.position, updated_at = excluded.updated_at
      WHERE excluded.updated_at >= listening.updated_at`).bind(user, id, b.chapter, b.position, Math.min(b.at, Date.now())).run();
    return json({ ok: true });
  }

  if (sub === 'progress' && m === 'PUT') {
    const b = await req.json().catch(() => ({}));
    if (!int(b.chapter) || b.chapter >= book.chapter_count || !(b.position >= 0 && b.position <= 1) || !int(b.at))
      return json({ error: 'Bad progress' }, 400);
    // Newest timestamp wins, so a late offline sync cannot rewind the reader
    const at = Math.min(b.at, Date.now());
    await db.batch([
      db.prepare(`INSERT INTO progress (user_id, book_id, chapter_idx, position, updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT(user_id, book_id) DO UPDATE SET chapter_idx = excluded.chapter_idx, position = excluded.position, updated_at = excluded.updated_at
        WHERE excluded.updated_at >= progress.updated_at`).bind(user, id, b.chapter, b.position, at),
      db.prepare('INSERT OR IGNORE INTO shelf (user_id, book_id) VALUES (?,?)').bind(user, id),
    ]);
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}
