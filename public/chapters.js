import { readContents, locateSections } from './contents.js';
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
  const chapters = uniq.map((m, i) => ({ title: m.title, check: m.confirmed === false, start: m.page, end: (uniq[i + 1]?.page ?? pages.length) - 1 }));
  if (chapters[0].start > 0) chapters.unshift({ title: 'Front matter', start: 0, end: chapters[0].start - 1 });
  return { method, chapters };
}

export function chapterText(pages, { start, end }) {
  return pages.slice(start, end + 1).map(l => l.join('\n')).join('\n')
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')
    .replace(/([^.!?:"”\n])\n(?=\p{Ll})/gu, '$1 ')
    .trim();
}
