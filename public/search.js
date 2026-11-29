// Finds the passages of a book that best match a question (keyword ranking, runs on the device).
const STOP = new Set('a an and are as at be been but by can did do does for from had has have how i if in into is it its me my of on or our should so than that the their them then there these they this those to was we were what when where which who whom why will with would you your about explain tell mean means book chapter'.split(' '));
export const words = text => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 1 && !STOP.has(w))
  .map(w => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** Cuts a chapter into pieces of about `size` characters, ending at a line or sentence where possible. */
export function passages(text, size = 900) {
  const out = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const part = text.slice(start, end);
      const cut = Math.max(part.lastIndexOf('\n'), part.lastIndexOf('. ') + 1);
      if (cut > size / 2) end = start + cut;
    }
    if (text.slice(start, end).trim()) out.push({ start, end });
    start = end;
  }
  return out;
}

/** chapters: [{idx, text}]. Returns the best passages as {chapter, start, end, text, position}. */
export function find(question, chapters, limit = 5) {
  const wanted = [...new Set(words(question))];
  if (!wanted.length) return [];
  const all = chapters.flatMap(c => passages(c.text).map(p => {
    const text = c.text.slice(p.start, p.end), list = words(text), count = new Map();
    for (const w of list) count.set(w, (count.get(w) || 0) + 1);
    return { chapter: c.idx, ...p, text, position: p.start / c.text.length, length: list.length, count };
  }));
  if (!all.length) return [];
  const average = all.reduce((n, p) => n + p.length, 0) / all.length || 1;
  const weight = new Map(wanted.map(w => { const n = all.filter(p => p.count.has(w)).length; return [w, Math.log(1 + (all.length - n + 0.5) / (n + 0.5))]; }));
  return all.map(p => ({ p, score: wanted.reduce((s, w) => { const f = p.count.get(w) || 0; return s + weight.get(w) * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * p.length / average)); }, 0) }))
    .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
    .map(({ p: { count, length, ...p } }) => p);
}
