// Books inside a book: a Bible is one book of 66 books, each with chapters ("Genesis 1", "Genesis 2"...).
// Nothing is saved for this: the groups are worked out from the chapter titles, so any book whose
// chapters are named "<Name> <number>" under several names gets a Book picker beside the Chapter picker.
const GENERIC = /^(chapter|unit|module|lesson|part|section|week|law|rule|page|step|day|session|book|volume|question|exercise|figure|table)$/i;

/** "1 Samuel 12" -> "1 Samuel". Null when the title is not a name followed by a number. */
export function partOf(title) {
  const m = /^(.{2,60}?)\s+(\d{1,3})$/.exec(String(title || '').trim());
  return m && !GENERIC.test(m[1]) ? m[1] : null;
}

/** chapters: [{idx, title}] in order. Returns [{name, idxs}] (runs of the same name), or null when the
 *  book is not made of books: most chapters must be named that way, under at least 3 different names. */
export function partsOf(chapters) {
  const list = Array.isArray(chapters) ? chapters : [];
  const named = list.map(c => partOf(c.title));
  if (named.filter(Boolean).length < Math.max(3, list.length * 0.8) || new Set(named.filter(Boolean)).size < 3) return null;
  const parts = [];
  list.forEach((c, i) => {
    // Pages before the first book are "Front matter"; an unnumbered page after a book (an index) stays with it
    const name = named[i] || (parts.length ? parts.at(-1).name : 'Front matter');
    if (parts.length && parts.at(-1).name === name) parts.at(-1).idxs.push(c.idx);
    else parts.push({ name, idxs: [c.idx] });
  });
  return parts;
}
