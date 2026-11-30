// Replaces a saved book's chapters in place, keeping what still belongs to them.
export const draftKey = (id, rev, i) => `books/${id}/v${rev}/ch${i}.txt`;
export const sideKey = textKey => textKey.replace(/\.txt$/, '.side.txt');
const CHUNK = 500_000; // keeps each statement's data well inside the database's size limit

// One statement per chunk of rows: the free plan limits how many statements one request may run
function insertAll(db, table, list) {
  const chunks = [];
  let size = CHUNK;
  for (const row of list) {
    const one = JSON.stringify(row);
    if (size + one.length > CHUNK) { chunks.push([]); size = 0; }
    chunks.at(-1).push(one); size += one.length;
  }
  return chunks.map(chunk => {
    const names = Object.keys(list[0]);
    return db.prepare(`INSERT OR REPLACE INTO ${table} (${names.join(', ')}) SELECT ${names.map(n => `json_extract(value, '$.${n}')`).join(', ')} FROM json_each(?)`)
      .bind(`[${chunk.join(',')}]`);
  });
}
async function listFiles(files, prefix) {
  const found = new Map();
  let cursor;
  do {
    const page = await files.list({ prefix, cursor });
    for (const o of page.objects) found.set(o.key, o);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return found;
}

/** old: chapter rows with etag. next: new chapters with etag, startPage, endPage.
 *  same: old idx -> new idx for identical text. to: old idx -> new idx where its notes and place belong. */
export function match(old, next) {
  const same = new Map(), used = new Set();
  for (const o of old) {
    const j = next.findIndex((n, i) => !used.has(i) && o.etag && n.etag === o.etag);
    if (j >= 0) { same.set(o.idx, j); used.add(j); }
  }
  const to = new Map(old.map(o => {
    if (same.has(o.idx)) return [o.idx, same.get(o.idx)];
    // Two chapters can share a page, so one that starts there comes first
    const starts = next.findIndex(n => n.startPage === o.start_page);
    const byPage = starts >= 0 ? starts : next.findIndex(n => n.startPage <= o.start_page && o.start_page <= n.endPage);
    return [o.idx, byPage >= 0 ? byPage : Math.min(o.idx, next.length - 1)];
  }));
  return { same, to };
}

export async function commit(env, id, rev, next) {
  const db = env.DB;
  const rows = async (sql) => (await db.prepare(sql).bind(id).all()).results;
  const old = await rows('SELECT * FROM chapters WHERE book_id = ? ORDER BY idx');
  const files = await listFiles(env.FILES, `books/${id}/`);
  for (const o of old) o.etag = files.get(o.text_key)?.etag;
  for (const [i, n] of next.entries()) {
    n.etag = files.get(draftKey(id, rev, i))?.etag;
    if (!n.etag) return false;
  }
  const { same, to } = match(old, next);
  const [notes, done, lessons, scores, progress, listening, art, flows] = await Promise.all(
    ['notes', 'done', 'lessons', 'scores', 'progress', 'listening', 'art', 'flows'].map(t => rows(`SELECT * FROM ${t} WHERE book_id = ?`)));
  const saved = { chapters: [], notes: [], done: [], lessons: [], scores: [], progress: [], listening: [], art: [], flows: [] };
  const kept = new Map([...same].map(([a, b]) => [b, old.find(o => o.idx === a)]));
  const batch = Object.keys(saved).map(t => db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).bind(id));
  for (const [i, n] of next.entries()) {
    const k = kept.get(i);
    saved.chapters.push({ book_id: id, idx: i, title: n.title, start_page: n.startPage, end_page: n.endPage, char_count: n.chars, text_key: draftKey(id, rev, i),
      audio_key: k?.audio_key ?? null, audio_status: k?.audio_status ?? 'none' });
  }
  // Notes are never dropped: ones that now share a chapter are joined
  const joined = new Map();
  for (const n of notes.sort((a, b) => a.chapter_idx - b.chapter_idx)) {
    const idx = to.get(n.chapter_idx) ?? 0, key = `${n.user_id}:${id}:${idx}`, have = joined.get(key);
    joined.set(key, have ? { ...have, body: `${have.body}\n\n${n.body}`, updated_at: Math.max(have.updated_at, n.updated_at) } : { ...n, id: key, chapter_idx: idx });
  }
  saved.notes = [...joined.values()];
  for (const [table, list] of [['done', done], ['lessons', lessons], ['art', art], ['flows', flows]])
    for (const r of list) if (same.has(r.chapter_idx)) saved[table].push({ ...r, chapter_idx: same.get(r.chapter_idx) });
  for (const s of scores) {
    if (s.quiz === 'final') saved.scores.push(s);
    else if (same.has(Number(s.quiz))) saved.scores.push({ ...s, quiz: String(same.get(Number(s.quiz))) });
  }
  for (const [table, list] of [['progress', progress], ['listening', listening]])
    for (const r of list) saved[table].push({ ...r, chapter_idx: to.get(r.chapter_idx) ?? 0, position: same.has(r.chapter_idx) ? r.position : 0 });
  for (const [table, list] of Object.entries(saved)) batch.push(...insertAll(db, table, list));
  batch.push(db.prepare('UPDATE books SET chapter_count = ?, revision = revision + 1 WHERE id = ?').bind(next.length, id));
  await db.batch(batch);
  // Only after the new version is saved are unused files removed
  const unused = old.flatMap(o => [o.text_key, sideKey(o.text_key), !same.has(o.idx) && o.audio_key])
    .concat(art.filter(a => !same.has(a.chapter_idx)).map(a => a.file_key)).filter(Boolean);
  for (let i = 0; i < unused.length; i += 1000) await env.FILES.delete(unused.slice(i, i + 1000));
  return true;
}
