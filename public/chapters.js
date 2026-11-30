import { readContents, locateSections, flat } from './contents.js';
// Pure functions: clean page text and split a book into chapters.
const norm = s => s.replace(/\d+/g, '#').trim().toLowerCase();

/** pages: string[][] (lines per page). Removes repeated headers/footers and page numbers. */
export function cleanPages(pages) {
  const seen = new Map();
  const edges = l => [...new Set([0, 1, l.length - 2, l.length - 1].filter(i => i >= 0 && i < l.length))];
  for (const l of pages) for (const k of new Set(edges(l).map(i => norm(l[i])))) seen.set(k, (seen.get(k) || 0) + 1);
  const limit = Math.max(3, Math.ceil(pages.length * 0.3));
  return pages.map(l => {
    const e = new Set(edges(l));
    return l.filter((line, i) => {
      if (!e.has(i)) return true;
      if (/^\s*(page\s*)?\d+(\s*of\s*\d+)?\s*$/i.test(line)) return false;
      // keep real chapter headings even though "Chapter #" repeats
      if (HEADING.test(line.trim()) && i === 0 && seen.get(norm(line)) < pages.length * 0.5) return true;
      return seen.get(norm(line)) < limit;
    });
  });
}

const HEADING = /^(chapter|unit|module|lesson|part|law|rule|section|week)\s+(\d+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(\s*[:.\-–—]\s*.{0,80}|\s*)$/i;

/** outline: [{title, page}] (0-based pages). contentsPages: unfiltered lines, used to read the Contents page.
 *  Returns {method, chapters: [{title, start, end}]} with inclusive pages. */
export function detectChapters(pages, outline = [], contentsPages = pages) {
  const { sections, listed } = locateSections(contentsPages, readContents(contentsPages));
  const usable = sections.length >= 3 && sections.filter(s => s.confirmed).length >= listed / 2;
  let marks = usable ? sections : outline.filter(o => o.page >= 0 && o.page < pages.length).sort((a, b) => a.page - b.page);
  let method = usable ? 'the Contents page' : 'bookmarks';
  if (marks.length < 2) {
    method = 'headings'; marks = []; const used = new Set();
    pages.forEach((lines, page) => {
      const top = lines.slice(0, 5);
      const hits = top.filter(l => HEADING.test(l.trim()));
      if (hits.length !== 1) return; // several on one page is usually a contents page
      const key = hits[0].trim().match(HEADING).slice(1, 3).join(' ').toLowerCase();
      if (used.has(key)) return;
      used.add(key); marks.push({ title: hits[0].trim(), page });
    });
  }
  if (!marks.length) return { method: 'none', chapters: [{ title: 'Full text', start: 0, end: pages.length - 1 }] };
  const uniq = marks.filter((m, i) => i === 0 || m.page !== marks[i - 1].page);
  const marked = uniq.map(m => {
    const line = m.heading ? pages[m.page].findIndex(l => flat(l) === m.heading) : -1;
    // A line or two above a heading is a page header or decoration, not the end of the chapter before
    return { title: m.title, check: m.confirmed === false, start: m.page, ...line > 2 && { line }, ...m.heading && { headed: true } };
  });
  if (marked[0].start > 0 || marked[0].line) marked.unshift({ title: 'Front matter', start: 0 });
  return { method, chapters: spans(marked, pages.length) };
}

/** Gives each chapter its end. rows: in order, {start, line?, headed?}. A chapter with a line starts partway
 *  down its first page, so the one before it runs on to that line. */
export function spans(rows, total) {
  return rows.map((row, i) => {
    const next = rows[i + 1];
    return { ...row, end: next ? next.start - (next.line ? 0 : 1) : total - 1,
      ...next?.line && { endLine: next.line }, ...next?.headed && { cut: true } };
  });
}

// The start of the next chapter's heading, left over at the foot of a page: "CH", "APTER" or "CHAPTER 5"
const LEFTOVER = /(^|\s)(CHAPTER|CHAPTE|CHAPT|CHAP|APTER|TER|CH)(\s+\d{1,3})?\s*$/;
export function chapterText(pages, { start, end, line = 0, endLine, cut }) {
  const part = pages.slice(start, end + 1).map((l, i) => l.slice(i ? 0 : line, endLine != null && start + i === end ? endLine : l.length));
  const lines = part.flat();
  while (cut && lines.length && LEFTOVER.test(lines.at(-1))) {
    const rest = lines.pop().replace(LEFTOVER, '').trim();
    if (rest) lines.push(rest);
  }
  return lines.join('\n')
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')
    .replace(/([^.!?:"”\n])\n(?=\p{Ll})/gu, '$1 ')
    .trim();
}
