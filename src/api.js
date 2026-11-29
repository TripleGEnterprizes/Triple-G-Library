export const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const MAX_PDF = 95 * 1024 * 1024, MAX_AUDIO = 95 * 1024 * 1024, MAX_TEXT = 2_000_000, MAX_CHAPTERS = 300;
const isAdmin = (env, u) => (env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).includes(u);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = v => Number.isInteger(v) && v >= 0;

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
    return json({ books: results.map(b => ({ ...b, canDelete: !!b.owned || isAdmin(env, user) })) });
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
    const [ch, pr, notes, done] = await db.batch([
      db.prepare("SELECT idx, title, start_page, end_page, char_count, audio_status = 'ready' AS audio FROM chapters WHERE book_id = ? ORDER BY idx").bind(id),
      db.prepare('SELECT chapter_idx, position, updated_at FROM progress WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx, body FROM notes WHERE book_id = ? AND user_id = ?').bind(id, user),
      db.prepare('SELECT chapter_idx FROM done WHERE book_id = ? AND user_id = ?').bind(id, user),
    ]);
    return json({ id, title: book.title, author: book.author, kind: book.kind, canDelete: book.owner_id === user || isAdmin(env, user), chapters: ch.results, progress: pr.results[0] || null,
      notes: Object.fromEntries(notes.results.map(n => [n.chapter_idx, n.body])), done: done.results.map(d => d.chapter_idx) });
  }
  if (!sub && m === 'DELETE') {
    if (book.owner_id !== user && !isAdmin(env, user)) return json({ error: 'Only the uploader or an admin can delete' }, 403);
    let cursor;
    do {
      const list = await env.FILES.list({ prefix: `books/${id}/`, cursor });
      if (list.objects.length) await env.FILES.delete(list.objects.map(o => o.key));
      cursor = list.truncated ? list.cursor : undefined;
    } while (cursor);
    await db.batch(['chapters', 'shelf', 'progress', 'notes', 'done'].map(t => db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).bind(id))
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
