import { writeLesson, sections, DAILY_UNITS, SECTION_COST, FLOW_COST, QUESTION_COST } from './lessons.js';
import { drawFlow } from './flow.js';
import { answer } from './ask.js';
import { drawScene, sceneCount, sceneStarts, lookOf, drawFrame } from './art.js';
import { receive } from './upload.js';
import { commit, draftKey, sideKey } from './rebuild.js';
import { percent } from '../public/percent.js';
import { lifeEvent, readingKind, sendToLife } from './lifelink.js';
import { notInBook, tidyQuestion } from '../public/review.js';
export const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const MAX_PDF = 95 * 1024 * 1024, MAX_AUDIO = 95 * 1024 * 1024, MAX_TEXT = 2_000_000, MAX_CHAPTERS = 1600, MAX_SCAN = 20_000_000;
// Large enough for notes joined together when chapters are rebuilt
const MAX_NOTE = 100_000;
const isAdmin = (env, u) => (env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).includes(u);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = v => Number.isInteger(v) && v >= 0;
const LATER = 'Try again after midnight UTC.';
// Stories are stored as books with a flag
const kindOf = b => (b.story ? 'story' : b.kind);
const columns = kind => [kind === 'course' ? 'course' : 'book', kind === 'story' ? 1 : 0];
async function saveText(files, key, b) {
  const text = typeof b.text === 'string' ? b.text : '', side = typeof b.side === 'string' ? b.side : '';
  if (!text.trim() || text.length > MAX_TEXT) return json({ error: 'Chapter is empty or too long' }, 400);
  if (side.length > MAX_TEXT) return json({ error: 'Side notes are too long' }, 400);
  await files.put(key, text);
  if (side.trim()) await files.put(sideKey(key), side); else await files.delete(sideKey(key));
}
/** Scores belong to the questions they were earned on, so they go with the lesson. */
const dropLesson = (db, id, idx) => db.batch([db.prepare('DELETE FROM lessons WHERE book_id = ? AND chapter_idx = ?').bind(id, idx),
  db.prepare('DELETE FROM scores WHERE book_id = ? AND quiz = ?').bind(id, String(idx))]);
/** Counts the cost before calling the AI, so the daily budget cannot be passed. */
/** Forgets a chapter's video, because the audio or the pictures it was made from have changed. */
const dropVideo = async (env, db, id, idx) => {
  const row = await db.prepare('SELECT video_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
  if (row?.video_key) await env.FILES.delete(row.video_key);
  await db.prepare('UPDATE chapters SET video_key = NULL, video_claimed_at = NULL WHERE book_id = ? AND idx = ?').bind(id, idx).run();
};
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
      `SELECT b.id, b.title, b.author, b.kind, b.story, b.chapter_count, b.revision,
       (SELECT COUNT(*) FROM chapters c WHERE c.book_id = b.id AND c.audio_status = 'ready') AS audio_count,
       (SELECT COUNT(*) FROM art a WHERE a.book_id = b.id) AS art_count,
       (SELECT COUNT(file_key) FROM scenes sc WHERE sc.book_id = b.id) AS scene_count,
       (SELECT COUNT(*) FROM flows f WHERE f.book_id = b.id) AS flow_count, b.owner_id = ?1 AS owned,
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
    return json({ books: results.map(({ story, ...b }) => ({ ...b, kind: kindOf({ ...b, story }), canDelete: !!b.owned || isAdmin(env, user),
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
      db.prepare('INSERT INTO books (id, owner_id, title, author, kind, story, file_hash) VALUES (?,?,?,?,?,?,?)')
        .bind(bid, user, title, str(b.author, 200) || null, ...columns(b.kind), hash),
      db.prepare('INSERT INTO shelf (user_id, book_id) VALUES (?,?)').bind(user, bid),
    ]);
    return json({ id: bid }, 201);
  }

  const book = id && await db.prepare('SELECT * FROM books WHERE id = ?').bind(id).first();
  if (!book || (book.status !== 'ready' && book.owner_id !== user && !isAdmin(env, user))) return json({ error: 'Not found' }, 404);
  const uploading = book.owner_id === user && book.status === 'uploading';

  if (!sub && m === 'GET') {
    const [ch, pr, notes, done, lessons, scores, heard, art, flows, reviews, scenes] = await db.batch([
      db.prepare("SELECT idx, title, start_page, end_page, char_count, audio_status = 'ready' AS audio, video_key IS NOT NULL AS video FROM chapters WHERE book_id = ? ORDER BY idx").bind(id),
      db.prepare('SELECT chapter_idx, position, updated_at FROM progress WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx, body FROM notes WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx FROM done WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx, data FROM lessons WHERE book_id = ?').bind(id),
      db.prepare('SELECT quiz, score, total, best FROM scores WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx, position, updated_at FROM listening WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx FROM art WHERE book_id = ?').bind(id),
      db.prepare('SELECT chapter_idx, data FROM flows WHERE book_id = ?').bind(id),
      db.prepare('SELECT qkey, status, data FROM reviews WHERE book_id = ?').bind(id),
      db.prepare('SELECT chapter_idx, COUNT(*) AS total, COUNT(file_key) AS ready FROM scenes WHERE book_id = ? GROUP BY chapter_idx').bind(id),
    ]);
    return json({ id, title: book.title, author: book.author, kind: kindOf(book), revision: book.revision, cloudVoice: book.cloud_voice, art: art.results.map(a => a.chapter_idx), scenes: Object.fromEntries(scenes.results.map(r => [r.chapter_idx, { total: r.total, ready: r.ready }])), canDelete: book.owner_id === user || isAdmin(env, user), chapters: ch.results, progress: pr.results[0] || null, listening: heard.results[0] || null,
      notes: Object.fromEntries(notes.results.map(n => [n.chapter_idx, n.body])), done: done.results.map(d => d.chapter_idx),
      lessons: Object.fromEntries(lessons.results.map(l => [l.chapter_idx, JSON.parse(l.data)])),
      flows: Object.fromEntries(flows.results.map(f => [f.chapter_idx, JSON.parse(f.data)])),
      scores: Object.fromEntries(scores.results.map(({ quiz, ...s }) => [quiz, s])),
      reviews: Object.fromEntries(reviews.results.map(r => [r.qkey, { status: r.status, ...r.data && { question: JSON.parse(r.data) } }])) });
  }
  const manager = book.owner_id === user || isAdmin(env, user);
  // A change made on a device that has not seen the latest chapters
  const stale = b => (b.rev || 0) !== book.revision;
  const changed = () => json({ error: 'The chapters changed. Open the book again.' }, 400);
  // The free cloud helper makes the rest of this book's audio in one voice
  if (sub === 'cloud-audio' && m === 'PUT') {
    if (!manager) return json({ error: 'Only the uploader or an admin can change this' }, 403);
    const { voice } = await req.json().catch(() => ({}));
    if (voice !== null && !/^[a-z]{2}_[a-z]{3,12}$/.test(voice || '')) return json({ error: 'Bad voice' }, 400);
    await db.prepare('UPDATE books SET cloud_voice = ? WHERE id = ?').bind(voice, id).run();
    return json({ ok: true });
  }
  if (!sub && m === 'PATCH') {
    const b = await req.json().catch(() => ({}));
    if (!manager) return json({ error: 'Only the uploader or an admin can change the type' }, 403);
    if (!['book', 'course', 'story'].includes(b.kind)) return json({ error: 'Bad type' }, 400);
    await db.prepare('UPDATE books SET kind = ?, story = ? WHERE id = ?').bind(...columns(b.kind), id).run();
    return json({ ok: true });
  }
  if (!sub && m === 'DELETE') {
    if (book.owner_id !== user && !isAdmin(env, user)) return json({ error: 'Only the uploader or an admin can delete' }, 403);
    let cursor;
    do {
      const list = await env.FILES.list({ prefix: `books/${id}/`, cursor });
      if (list.objects.length) await env.FILES.delete(list.objects.map(o => o.key));
      cursor = list.truncated ? list.cursor : undefined;
    } while (cursor);
    await db.batch(['chapters', 'shelf', 'progress', 'notes', 'done', 'lessons', 'scores', 'listening', 'art', 'scenes', 'flows', 'reviews'].map(t => db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).bind(id))
      .concat(db.prepare('DELETE FROM books WHERE id = ?').bind(id)));
    return json({ ok: true });
  }

  if (sub === 'pdf' && n === undefined && m === 'GET') {
    const o = await env.FILES.get(`books/${id}/original.pdf`);
    if (!o) return json({ error: 'The original PDF is missing' }, 404);
    return new Response(o.body, { headers: { 'content-type': 'application/pdf', 'cache-control': 'private, no-store' } });
  }
  // Rebuilding: new chapter text is staged under its own version, then swapped in all at once
  if (sub === 'draft' && part !== undefined && m === 'PUT') {
    const i = Number(part);
    if (!manager || book.status !== 'ready') return json({ error: 'Only the uploader or an admin can rebuild' }, 403);
    if (!/^[a-z0-9]{8,32}$/.test(n) || !int(i) || i >= MAX_CHAPTERS) return json({ error: 'Bad chapter' }, 400);
    return await saveText(env.FILES, draftKey(id, n, i), await req.json().catch(() => ({}))) || json({ ok: true });
  }
  if (sub === 'rebuild' && n === undefined && m === 'POST') {
    if (!manager || book.status !== 'ready') return json({ error: 'Only the uploader or an admin can rebuild' }, 403);
    const b = await req.json().catch(() => ({})), list = Array.isArray(b.chapters) ? b.chapters : [];
    if (!/^[a-z0-9]{8,32}$/.test(b.rev) || !list.length || list.length > MAX_CHAPTERS || !list.every(c => int(c?.startPage) && int(c.endPage) && int(c.chars)))
      return json({ error: 'Bad chapters' }, 400);
    const next = list.map((c, i) => ({ title: str(c.title, 200) || `Chapter ${i + 1}`, startPage: c.startPage, endPage: c.endPage, chars: c.chars }));
    if (!await commit(env, id, b.rev, next)) return json({ error: 'Some chapters are missing' }, 400);
    return json({ ok: true });
  }

  // Text recognition results of a scanned book, so a rebuild does not have to scan it again
  if (sub === 'scan' && n === undefined) {
    const key = `books/${id}/scan.json`;
    if (m === 'GET') {
      const o = await env.FILES.get(key);
      if (!o) return json({ error: 'No saved scan' }, 404);
      return new Response(o.body, { headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } });
    }
    if (m === 'PUT') {
      if (!manager) return json({ error: 'Only the uploader or an admin can save the scan' }, 403);
      const body = await req.text();
      let scan;
      try { scan = JSON.parse(body); } catch {}
      if (body.length > MAX_SCAN || !Array.isArray(scan?.pages)) return json({ error: 'Bad scan' }, 400);
      await env.FILES.put(key, body);
      return json({ ok: true });
    }
  }
  if (sub === 'pdf' && n === undefined && (m === 'PUT' || m === 'POST')) {
    if (!uploading) return json({ error: 'Not allowed' }, 403);
    const got = await receive(req, env.FILES, () => `books/${id}/original.pdf`, 'application/pdf', MAX_PDF, 'PDF must be under 95 MB');
    return got.reply || json({ ok: true });
  }

  if (sub === 'chapters' && n !== undefined) {
    const idx = Number(n);
    if (!int(idx) || idx >= MAX_CHAPTERS) return json({ error: 'Bad chapter' }, 400);
    const key = `books/${id}/ch${idx}.txt`;
    const saved = () => db.prepare('SELECT text_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
    // A chapter video is shared too; the cloud helper makes it from the audio and the pictures
    if (part === 'video' && m === 'GET') {
      const row = await db.prepare('SELECT video_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
      const o = row?.video_key && await env.FILES.get(row.video_key);
      if (!o) return json({ error: 'No video yet' }, 404);
      return new Response(o.body, { headers: { 'content-type': 'video/mp4', 'cache-control': 'private, no-store' } });
    }
    // Audio is shared: the first person to make it saves it for everyone
    if (part === 'audio') {
      const row = await db.prepare('SELECT audio_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
      if (!row) return json({ error: 'Not found' }, 404);
      if (m === 'GET') {
        const o = row.audio_key && await env.FILES.get(row.audio_key);
        if (!o) return json({ error: 'No audio yet' }, 404);
        return new Response(o.body, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, no-store' } });
      }
      if (m === 'PUT' || m === 'POST') {
        if (book.status !== 'ready') return json({ error: 'Not allowed' }, 403);
        if (row.audio_key && !manager) return json({ error: 'This chapter already has audio' }, 409);
        const bad = 'Audio must be an MP3 under 95 MB';
        if (m === 'PUT' && req.headers.get('content-type') !== 'audio/mpeg') return json({ error: bad }, 413);
        const got = await receive(req, env.FILES, file => `books/${id}/audio/${file}.mp3`, 'audio/mpeg', MAX_AUDIO, bad);
        if (got.reply) return got.reply;
        const mp3 = got.key;
        await db.prepare("UPDATE chapters SET audio_key = ?, audio_status = 'ready' WHERE book_id = ? AND idx = ?").bind(mp3, id, idx).run();
        if (row.audio_key) await env.FILES.delete(row.audio_key);
        await dropVideo(env, db, id, idx);
        return json({ ok: true });
      }
      if (m === 'DELETE') {
        if (!manager) return json({ error: 'Only the uploader or an admin can delete audio' }, 403);
        if (row.audio_key) await env.FILES.delete(row.audio_key);
        await db.prepare("UPDATE chapters SET audio_key = NULL, audio_status = 'none' WHERE book_id = ? AND idx = ?").bind(id, idx).run();
        await dropVideo(env, db, id, idx);
        return json({ ok: true });
      }
      return json({ error: 'Not found' }, 404);
    }
    if (part) return json({ error: 'Not found' }, 404);
    if (m === 'PUT') {
      if (!uploading) return json({ error: 'Not allowed' }, 403);
      const b = await req.json().catch(() => ({}));
      const bad = await saveText(env.FILES, key, b);
      if (bad) return bad;
      await db.prepare('INSERT OR REPLACE INTO chapters (book_id, idx, title, start_page, end_page, char_count, text_key) VALUES (?,?,?,?,?,?,?)')
        .bind(id, idx, str(b.title, 200) || `Chapter ${idx + 1}`, b.startPage ?? null, b.endPage ?? null, b.text.length, key).run();
      return json({ ok: true });
    }
    if (m === 'GET') {
      const row = await saved(), o = row && await env.FILES.get(row.text_key);
      if (!o) return json({ error: 'Not found' }, 404);
      const s = await env.FILES.get(sideKey(row.text_key));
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
      if (stale(await req.json().catch(() => ({})))) return changed();
      await db.prepare(m === 'PUT' ? 'INSERT OR IGNORE INTO done (user_id, book_id, chapter_idx) VALUES (?,?,?)' : 'DELETE FROM done WHERE user_id = ? AND book_id = ? AND chapter_idx = ?')
        .bind(user, id, idx).run();
      return json({ ok: true });
    }
    if (sub === 'notes' && m === 'PUT') {
      const b = await req.json().catch(() => ({}));
      if (typeof b.body !== 'string' || b.body.length > MAX_NOTE || !int(b.at)) return json({ error: 'Bad note' }, 400);
      // A note typed before a rebuild is added to what is there, so nothing is overwritten
      if (stale(b)) {
        const have = await db.prepare('SELECT body FROM notes WHERE id = ?').bind(`${user}:${id}:${idx}`).first();
        if (have && !have.body.includes(b.body)) b.body = `${have.body}\n\n${b.body}`;
      }
      await db.prepare(`INSERT INTO notes (id, user_id, book_id, chapter_idx, body, updated_at) VALUES (?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at WHERE excluded.updated_at >= notes.updated_at`)
        .bind(`${user}:${id}:${idx}`, user, id, idx, b.body, Math.min(b.at, Date.now())).run();
      return json({ ok: true });
    }
  }

  // Lessons are shared: written once, then the same for everyone
  if (sub === 'lessons' && !part && (m === 'POST' || m === 'DELETE')) {
    const idx = Number(n);
    if (n === undefined || !int(idx) || idx >= book.chapter_count) return json({ error: 'Bad chapter' }, 400);
    if (m === 'DELETE') {
      if (!manager) return json({ error: 'Only the uploader or an admin can replace a lesson' }, 403);
      await dropLesson(db, id, idx);
      return json({ ok: true });
    }
    // A replacement is written first, so the old lesson survives if the AI fails
    const replace = url.searchParams.has('replace');
    if (replace && !manager) return json({ error: 'Only the uploader or an admin can replace a lesson' }, 403);
    if (book.status !== 'ready' || book.kind !== 'course') return json({ error: 'Lessons are for courses' }, 400);
    const saved = () => db.prepare('SELECT data FROM lessons WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).first();
    const old = await saved();
    if (old && !replace) return json({ lesson: JSON.parse(old.data) });
    const chapter = await db.prepare('SELECT title, text_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
    const file = chapter && await env.FILES.get(chapter.text_key);
    if (!file) return json({ error: 'Not found' }, 404);
    const body = await file.text();
    if (body.trim().length < 300) return json({ error: 'This module is too short for a lesson' }, 400);
    if (!await spend(db, SECTION_COST * sections(body).length)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
    let lesson;
    try { lesson = await writeLesson(env.AI, chapter.title, body); }
    catch (e) { console.error(e); return json({ error: `The AI could not write this lesson. Try again; if it keeps failing, today's free allowance may be used up. ${LATER}` }, 502); }
    if (!lesson) return json({ error: 'The AI could not write a quiz that passed the checks. Try again.' }, 502);
    if (replace) await dropLesson(db, id, idx);
    await db.prepare('INSERT OR IGNORE INTO lessons (book_id, chapter_idx, data, created_by, created_at) VALUES (?,?,?,?,?)')
      .bind(id, idx, JSON.stringify(lesson), user, Date.now()).run();
    return json({ lesson: JSON.parse((await saved()).data) }, 201);
  }

  // Flowcharts are shared and shown as soon as they are drawn, each step with its source
  if (sub === 'flows' && !part && (m === 'POST' || m === 'DELETE')) {
    const idx = Number(n);
    if (n === undefined || !int(idx) || idx >= book.chapter_count) return json({ error: 'Bad chapter' }, 400);
    if (m === 'DELETE') {
      if (!manager) return json({ error: 'Only the uploader or an admin can remove a flowchart' }, 403);
      await db.prepare('DELETE FROM flows WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).run();
      return json({ ok: true });
    }
    if (book.status !== 'ready' || book.story) return json({ error: 'Flowcharts are for courses and technical books' }, 400);
    const saved = () => db.prepare('SELECT data FROM flows WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).first();
    const old = await saved();
    if (old) return json({ flow: JSON.parse(old.data) });
    const chapter = await db.prepare('SELECT title, text_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
    const file = chapter && await env.FILES.get(chapter.text_key);
    if (!file) return json({ error: 'Not found' }, 404);
    const body = await file.text();
    if (body.trim().length < 300) return json({ error: 'This chapter is too short for a flowchart' }, 400);
    if (!await spend(db, FLOW_COST)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
    let flow;
    try { flow = await drawFlow(env.AI, chapter.title, body); }
    catch (e) { console.error(e); return json({ error: `The AI could not draw this flowchart. Try again; if it keeps failing, today's free allowance may be used up. ${LATER}` }, 502); }
    if (!flow) return json({ flow: null });
    await db.prepare('INSERT OR IGNORE INTO flows (book_id, chapter_idx, data, created_by, created_at) VALUES (?,?,?,?,?)')
      .bind(id, idx, JSON.stringify(flow), user, Date.now()).run();
    return json({ flow: JSON.parse((await saved()).data) }, 201);
  }

  // Questions are answered from passages the reader's device picked; the text is re-read here
  if (sub === 'ask' && n === undefined && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const question = str(b.question, 500), picked = Array.isArray(b.passages) ? b.passages : [];
    const sound = p => int(p?.chapter) && p.chapter < book.chapter_count && int(p.start) && int(p.end) && p.end > p.start && p.end - p.start <= 1500;
    if (book.status !== 'ready' || !question || !picked.length || picked.length > 6 || !picked.every(sound)) return json({ error: 'Bad question' }, 400);
    const texts = new Map();
    for (const i of new Set(picked.map(p => p.chapter))) {
      const row = await db.prepare('SELECT text_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, i).first();
      texts.set(i, row && await (await env.FILES.get(row.text_key))?.text() || '');
    }
    const parts = picked.map(p => texts.get(p.chapter).slice(p.start, p.end));
    if (parts.some(t => !t.trim())) return json({ error: 'The book changed. Open it again.' }, 400);
    if (!await spend(db, QUESTION_COST)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
    let reply;
    try { reply = await answer(env.AI, question, parts); }
    catch (e) { console.error(e); return json({ error: `The AI could not answer. Try again; if it keeps failing, today's free allowance may be used up. ${LATER}` }, 502); }
    return reply ? json(reply) : json({ error: 'The AI returned an unusable answer. Try again.' }, 502);
  }

  // Story artwork is shared, like lessons
  if (sub === 'art' && !part) {
    const idx = Number(n);
    if (n === undefined || !int(idx) || idx >= book.chapter_count) return json({ error: 'Bad chapter' }, 400);
    const saved = () => db.prepare('SELECT file_key FROM art WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).first();
    const old = await saved();
    if (m === 'GET') {
      const o = old && await env.FILES.get(old.file_key);
      if (!o) return json({ error: 'No artwork yet' }, 404);
      return new Response(o.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' } });
    }
    if (m === 'DELETE') {
      if (!manager) return json({ error: 'Only the uploader or an admin can remove artwork' }, 403);
      if (old) await env.FILES.delete(old.file_key);
      await db.prepare('DELETE FROM art WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).run();
      return json({ ok: true });
    }
    if (m === 'POST') {
      if (book.status !== 'ready' || !book.story) return json({ error: 'Artwork is for stories' }, 400);
      if (old) return json({ ok: true });
      const chapter = await db.prepare('SELECT title, text_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
      const file = chapter && await env.FILES.get(chapter.text_key);
      if (!file) return json({ error: 'Not found' }, 404);
      if (!await spend(db, QUESTION_COST)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
      let image;
      try { image = await drawScene(env.AI, chapter.title, await file.text()); }
      catch (e) { console.error(e); }
      if (!image) return json({ error: `The AI could not draw this chapter. Try again; if it keeps failing, today's free allowance may be used up. ${LATER}` }, 502);
      const fileKey = `books/${id}/art/${crypto.randomUUID()}.jpg`;
      await env.FILES.put(fileKey, image, { httpMetadata: { contentType: 'image/jpeg' } });
      await db.prepare('INSERT OR IGNORE INTO art (book_id, chapter_idx, file_key, created_by) VALUES (?,?,?,?)').bind(id, idx, fileKey, user).run();
      if ((await saved()).file_key !== fileKey) await env.FILES.delete(fileKey); // someone else drew it first
      return json({ ok: true }, 201);
    }
  }

  // Slideshow pictures: several scenes for each chapter, shared like the other artwork
  if (sub === 'scenes' && n !== undefined) {
    const idx = Number(n);
    if (!int(idx) || idx >= book.chapter_count) return json({ error: 'Bad chapter' }, 400);
    const rows = async () => (await db.prepare('SELECT n, start_char, look, file_key FROM scenes WHERE book_id = ? AND chapter_idx = ? ORDER BY n').bind(id, idx).all()).results;
    if (part !== undefined) {
      const k = Number(part), row = m === 'GET' && int(k) ? (await rows()).find(r => r.n === k) : null;
      const o = row?.file_key && await env.FILES.get(row.file_key);
      if (!o) return json({ error: 'No picture yet' }, 404);
      return new Response(o.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' } });
    }
    if (m === 'GET') {
      const list = await rows(), chapter = await db.prepare('SELECT char_count FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
      return json({ chars: chapter?.char_count || 0, scenes: list.map(r => ({ n: r.n, start: r.start_char, ready: !!r.file_key })) });
    }
    if (m === 'DELETE') {
      if (!manager) return json({ error: 'Only the uploader or an admin can remove pictures' }, 403);
      for (const r of await rows()) if (r.file_key) await env.FILES.delete(r.file_key);
      await db.prepare('DELETE FROM scenes WHERE book_id = ? AND chapter_idx = ?').bind(id, idx).run();
      await dropVideo(env, db, id, idx);
      return json({ ok: true });
    }
    if (m === 'POST') {
      if (book.status !== 'ready' || !book.story) return json({ error: 'Pictures are for stories' }, 400);
      const chapter = await db.prepare('SELECT title, text_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, idx).first();
      const file = chapter && await env.FILES.get(chapter.text_key);
      if (!file) return json({ error: 'Not found' }, 404);
      const text = await file.text();
      let list = await rows();
      if (!list.length) {
        if (!await spend(db, QUESTION_COST)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
        let look = '';
        try { look = await lookOf(env.AI, chapter.title, text); } catch (e) { console.error(e); }
        await db.batch(sceneStarts(text, sceneCount(text.length)).map((at, k) =>
          db.prepare('INSERT OR IGNORE INTO scenes (book_id, chapter_idx, n, start_char, look, created_by) VALUES (?,?,?,?,?,?)').bind(id, idx, k, at, look, user)));
        list = await rows();
      }
      const next = list.find(r => !r.file_key);
      if (!next) return json({ total: list.length, drawn: list.length, done: true });
      if (!await spend(db, QUESTION_COST)) return json({ error: `The daily AI limit is used up. ${LATER}` }, 429);
      const end = list.find(r => r.n === next.n + 1)?.start_char ?? text.length;
      let image;
      try { image = await drawFrame(env.AI, next.look, text.slice(next.start_char, end)); }
      catch (e) { console.error(e); }
      if (!image) return json({ error: `The AI could not draw this picture. Try again; if it keeps failing, today's free allowance may be used up. ${LATER}` }, 502);
      const fileKey = `books/${id}/scenes/${idx}-${next.n}-${crypto.randomUUID()}.jpg`;
      await env.FILES.put(fileKey, image, { httpMetadata: { contentType: 'image/jpeg' } });
      await db.prepare('UPDATE scenes SET file_key = ? WHERE book_id = ? AND chapter_idx = ? AND n = ? AND file_key IS NULL').bind(fileKey, id, idx, next.n).run();
      list = await rows();
      if (list.find(r => r.n === next.n).file_key !== fileKey) await env.FILES.delete(fileKey); // someone else drew it first
      const drawn = list.filter(r => r.file_key).length;
      return json({ total: list.length, drawn, done: drawn === list.length }, 201);
    }
  }

  // Shared decisions on quiz questions. Anyone may report one; only a manager may approve or remove.
  if (sub === 'reviews' && /^[0-9a-f]{16}$/.test(n || '') && !part && m === 'PUT') {
    const b = await req.json().catch(() => ({}));
    if (!['approved', 'removed', 'flagged'].includes(b.status)) return json({ error: 'Bad decision' }, 400);
    if (b.status !== 'flagged' && !manager) return json({ error: 'Only the uploader or an admin can approve or remove questions' }, 403);
    let question = null;
    if (b.status === 'approved') {
      question = tidyQuestion(b.question);
      if (!question) return json({ error: 'A question needs wording, different answers and one marked correct' }, 400);
      // An AI question counts only if it can be found in its chapter
      if (question.from === 'ai') {
        const row = int(b.chapter) && await db.prepare('SELECT text_key FROM chapters WHERE book_id = ? AND idx = ?').bind(id, b.chapter).first();
        const text = row && await env.FILES.get(row.text_key);
        const missing = text ? notInBook(question, await text.text()) : 'Its chapter is missing.';
        if (missing) return json({ error: `This AI question cannot count yet. ${missing}` }, 400);
      }
    }
    const old = await db.prepare('SELECT status FROM reviews WHERE book_id = ? AND qkey = ?').bind(id, n).first();
    // A removed question stays removed when someone who saw it earlier reports it
    if (b.status === 'flagged' && old?.status === 'removed') return json({ ok: true });
    await db.prepare(`INSERT INTO reviews (book_id, qkey, status, data, updated_by, updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(book_id, qkey) DO UPDATE SET status = excluded.status, data = COALESCE(excluded.data, data), updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(id, n, b.status, question && JSON.stringify(question), user, Date.now()).run();
    return json({ ok: true });
  }

  // Private scores: one per module quiz, "p1" and up for the book's practice tests, and "final" for the course test
  if (sub === 'scores' && !part && m === 'PUT') {
    const b = await req.json().catch(() => ({}));
    const known = n === 'final' || /^p([1-9]|[1-4]\d)$/.test(n || '') || (/^\d{1,3}$/.test(n || '') && Number(n) < book.chapter_count);
    if (!known || !int(b.score) || !int(b.total) || !b.total || b.total > 100 || b.score > b.total || !int(b.best) || b.best > 100 || !int(b.at))
      return json({ error: 'Bad score' }, 400);
    if (stale(b)) return changed();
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
    if (stale(b)) return changed();
    await db.prepare(`INSERT INTO listening (user_id, book_id, chapter_idx, position, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(user_id, book_id) DO UPDATE SET chapter_idx = excluded.chapter_idx, position = excluded.position, updated_at = excluded.updated_at
      WHERE excluded.updated_at >= listening.updated_at`).bind(user, id, b.chapter, b.position, Math.min(b.at, Date.now())).run();
    return json({ ok: true });
  }

  // Owner-only: a finished listen ticks the Reading (or Bible) habit in Triple G Life. Inert for everyone else.
  if (sub === 'reading-log' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    // A whole Bible is one book, so its log names the chapter read ("Bible - John 3"), not just the Bible
    const ch = readingKind(book.title) === 'bible' && int(Number(n)) ? await db.prepare('SELECT title FROM chapters WHERE book_id = ? AND idx = ?').bind(id, Number(n)).first() : null;
    const sent = await sendToLife(env, user, lifeEvent(book, Number(n), b, Date.now(), ch?.title));
    if (sent === 'retry') return json({ error: 'Life did not answer. Trying again later.' }, 502);
    return json({ ok: true });
  }

  if (sub === 'progress' && m === 'PUT') {
    const b = await req.json().catch(() => ({}));
    if (!int(b.chapter) || b.chapter >= book.chapter_count || !(b.position >= 0 && b.position <= 1) || !int(b.at))
      return json({ error: 'Bad progress' }, 400);
    if (stale(b)) return changed();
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
