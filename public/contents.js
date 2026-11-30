// Pure functions: read a Contents page and find where each section starts.
export const flat = s => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
const isContentsPage = l => [...l.slice(0, 4), ...l.slice(-3)].some(x => /^\W*(?:\w{1,6}\W+)?(?:table of )?contents(?:\W+\w{1,6})?\W*$/i.test(x.trim()));
const PAGED = /^(.{1,90}?)[\s.,·…_-]*\bpage\s*(\d\S{0,6}|[ivxl]{1,7}|[sSB]{1,2}|[^\w\s]\S{0,3})$/i;
const NUMBERED = /^(.{2,90}?)(?:\s*[.·…_]{2,}\s*|\s+)(\d{1,4}|[ivxl]{1,7})$/;
const capsLine = s => /\p{Lu}{2}/u.test(s) && s === s.toUpperCase();
// A line that is only "CHAPTER 2", however it is decorated: "____CHAPTER 2____"
const WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';
const BANNER = new RegExp(`^[\\W_]*(chapter|part|unit|module|lesson|law|rule|section|week)[\\s_]+(\\d{1,3}|[ivxl]{1,7}|${WORDS})[\\W_]*$`, 'i');
// Text recognition can space the letters out: "‘CH A PT E R ; 7"
const SPACED = /^(CHAPTER|PART|UNIT|MODULE|LESSON|LAW|SECTION|WEEK)(\d{1,3})$/;
const bannerOf = line => line.match(BANNER) || (line.length <= 30 ? flat(line).match(SPACED) : null);
const DOTS = /^(.*?\S)\s*(?:[.·…_]\s?){3,}\s*(\S{0,7})$/;
const BACK = /^(appendix|bibliography|selected bibliography|index|glossary|notes|references|afterword|epilogue|conclusion|about the author)\b/i;
const strip = s => s.replace(/^[\s_–—|-]+|(?:[\s_|–—-]|[.·…]\s*){2,}$|[\s_|–—-]+$/g, '').trim();
const titleCase = s => s !== s.toUpperCase() ? s : s.toLowerCase().replace(/(^|[\s(“"—-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
  .replace(/(?<=[^:?.!]\s\(?)(A|An|And|At|Of|The|Or|To|In|On|For)\b/g, w => w.toLowerCase());
const pageNumber = s => /^\d{1,4}$/.test(s || '') ? Number(s) : null;

/** "Title . . . . 12" -> {label, page}. Lines without a page number keep their whole text. */
export function parseLine(line) {
  const p = line.match(PAGED);
  if (p) return { label: strip(p[1]), page: pageNumber(p[2]), paged: true };
  const m = line.match(DOTS) || line.match(NUMBERED);
  return m ? { label: strip(m[1]), page: pageNumber(m[2]) } : { label: strip(line), page: null };
}

/** Chapter banners with the title beneath and unnumbered topics inside each chapter. */
function readBanners(lines) {
  const entries = []; let chapter = null, titling = false;
  // Some layouts put section titles in capitals and the topics under them in mixed case
  const mixedTopics = lines.filter(l => !capsLine(l)).length > lines.length / 3;
  for (const [n, line] of lines.entries()) {
    const banner = bannerOf(line);
    if (banner) { chapter = { label: titleCase(`${banner[1]} ${banner[2]}`.toUpperCase()), banner: flat(banner[1] + banner[2]), sub: [], page: null }; entries.push(chapter); titling = true; continue; }
    const isEntry = DOTS.test(line) || NUMBERED.test(line);
    const { label, page } = parseLine(line);
    // A title in capitals ends where the mixed-case topics begin
    const topic = chapter?.sub.length && capsLine(chapter.sub[0]) && !capsLine(label);
    if (chapter && titling && !isEntry && !topic && chapter.sub.length < 5) { if (/\p{L}/u.test(label)) chapter.sub.push(label); continue; }
    titling = false;
    // A capitals line with topics under it is a section of its own, such as an introduction or conclusion
    const heading = !isEntry && mixedTopics && capsLine(label) && flat(label).length >= 8 && lines[n + 1] && !capsLine(lines[n + 1]) && !bannerOf(lines[n + 1]) &&
      (!chapter || capsLine(chapter.sub[0] || ''));
    if (heading) { entries.push({ label: titleCase(label), key: label, sub: '', page: null }); chapter = null; continue; }
    if (!isEntry || !/\p{L}/u.test(label)) continue;
    if (!chapter || BACK.test(label)) { entries.push({ label: titleCase(label), key: label, sub: '', page }); chapter = null; }
    else chapter.page ??= page; // the first topic shows where its chapter begins
  }
  return entries.map(e => e.banner ? { ...e, sub: titleCase(e.sub.join(' ')) } : e);
}

export function readContents(pages) {
  const first = pages.slice(0, 60).findIndex(isContentsPage);
  if (first < 0) return { entries: [], first: -1, end: -1 };
  let end = first;
  // Two or more chapter banners on one page means the Contents is still going
  const continues = l => isContentsPage(l) || l.filter(x => DOTS.test(x.trim())).length >= 4 || l.filter(x => bannerOf(x.trim())).length >= 2;
  // So does a page that is only short headings, none already listed, after a Contents with chapter banners.
  // A page that repeats listed titles is the start of the book itself.
  const moreHeadings = l => {
    const before = pages.slice(first, end + 1).flat(), listed = new Set(before.map(flat));
    return before.filter(x => bannerOf(x.trim())).length >= 2 && l.length >= 3 && l.every(x => x.trim().length <= 75 && !/[.?!]["”']?$/.test(x.trim())) &&
      l.filter(x => flat(x).length >= 8 && listed.has(flat(x))).length <= 1;
  };
  while (end + 1 < pages.length && end - first < 20 && (continues(pages[end + 1]) || moreHeadings(pages[end + 1]))) end++;
  const lines = pages.slice(first, end + 1).flat().map(s => s.trim()).filter(s => !isContentsPage([s]));
  // Style A: "LAW 1 page 1" followed by the title in capitals. Style B: "Title ..... 12"
  const paged = lines.filter(l => PAGED.test(l)).length >= 3;
  if (!paged && lines.filter(l => bannerOf(l)).length >= 2) return { entries: readBanners(lines), first, end };
  const re = paged ? PAGED : NUMBERED, entries = [];
  lines.forEach((line, i) => {
    const m = line.match(re); if (!m) return;
    const label = m[1].replace(/[\s.,·…_-]+$/, ''), sub = [];
    if (paged) for (let j = i + 1; j < lines.length && sub.length < 3 && capsLine(lines[j]) && !re.test(lines[j]); j++) sub.push(lines[j]);
    const num = /^\d+$/.test(m[2]) ? Number(m[2]) : null;
    if (/\p{L}/u.test(label)) entries.push({ label, sub: sub.join(' '), page: num });
  });
  return { entries, first, end };
}

/** Confirms each entry against the pages, because printed numbers differ from PDF numbers. */
export function locateSections(pages, { entries, end }) {
  const heads = pages.map(l => flat(l.slice(0, 10).join(' ')));
  const match = (e, i) => {
    if (e.banner) return pages[i].slice(0, 6).some(l => flat(l) === e.banner) || (flat(e.sub).length >= 8 && heads[i].includes(flat(e.sub).slice(0, 40)));
    if (e.sub) return heads[i].includes(flat(e.sub).slice(0, 40));
    const key = flat(e.key || e.label);
    return pages[i].slice(0, 5).some(l => flat(l) === key) || (key.length >= 12 && heads[i].includes(key));
  };
  // "CHAPTER 5" on its own line with the title right under it, even halfway down a page
  const strong = (e, from) => {
    const title = flat(e.sub).slice(0, 40);
    for (let i = from; i < pages.length; i++) {
      const j = pages[i].findIndex((l, j) => flat(l) === e.banner && (title ? flat(pages[i].slice(j + 1, j + 7).join(' ')).includes(title) : j < 6));
      if (j >= 0) return i;
    }
    return null;
  };
  const found = [];
  let from = end + 1;
  for (const [k, e] of entries.entries()) {
    let at = null, headed = false;
    if (e.banner) {
      at = strong(e, from);
      // If the next chapter's heading comes first, this one is a repeat further back, such as in the notes
      const after = entries.slice(k + 1).find(n => n.banner), then = at != null && after ? strong(after, from) : null;
      if (then != null && then < at) at = null;
      headed = at != null;
    }
    if (at == null) {
      for (let i = from; i < pages.length; i++) if (match(e, i)) { at = i; break; }
      // A match far beyond the next entries is probably a back-of-book mention
      const offs = found.filter(f => f.at != null && f.e.page != null).map(f => f.at - f.e.page);
      if (at != null && e.page != null && offs.length >= 3 && Math.abs(at - e.page - median(offs)) > 30) at = null;
    }
    found.push({ e, at, headed });
    if (at != null) from = at + 1;
  }
  const offs = found.filter(f => f.at != null && f.e.page != null).map(f => f.at - f.e.page);
  const offset = offs.length ? median(offs) : null;
  let last = end;
  const out = [];
  for (let k = 0; k < found.length; k++) {
    const { e, at, headed } = found[k];
    let start = at;
    if (start == null && offset != null && e.page != null) {
      const guess = e.page + offset, next = found.slice(k + 1).find(f => f.at != null)?.at ?? pages.length;
      if (guess > last && guess < next) start = guess;
    }
    if (start == null || start <= last || start >= pages.length) continue;
    // The heading on the page itself is usually read more cleanly than the Contents line
    const printed = (e.banner || e.key) && at != null && start === at ? headingText(pages[at], e.sub || e.label) : null;
    const banner = at != null && !e.banner && pages[at][0]?.trim().match(BANNER);
    const title = [banner && titleCase(`${banner[1]} ${banner[2]}`.toUpperCase()), ...e.sub ? [e.label, printed || e.sub] : [printed || e.label]].filter(Boolean).join(': ');
    // A foreword or survey listed beside the chapters can also begin partway down a page
    const alone = !e.banner && e.key && at != null && start === at && pages[at].findIndex(l => flat(l) === flat(e.key)) > 0;
    const heading = headed && start === at ? e.banner : alone ? flat(e.key) : null;
    out.push({ title: title.slice(0, 200), page: start, confirmed: at != null, ...heading && { heading } });
    last = start;
  }
  return { sections: out, listed: entries.length };
}
/** The lines near the top of a page that spell the wanted title, ignoring spacing and capitals. */
function headingText(lines, wanted) {
  const key = flat(wanted), top = lines.slice(0, 8);
  for (let i = 0; i < top.length; i++)
    for (let j = i + 1; j <= Math.min(i + 3, top.length); j++) {
      const text = top.slice(i, j).join(' ').trim();
      if (flat(text) === key) return titleCase(text);
    }
  return null;
}
/** For any other layout: the reader ticks the Contents lines that are chapters.
 *  Every ticked line is returned; ones that could not be found are marked for checking. */
export function locatePicked(pages, picked, end, lines = []) {
  const entries = picked.map(text => {
    const e = parseLine(text), sub = [];
    // "LAW 1 page 1" keeps its title on the capital lines underneath
    if (e.paged) for (let j = lines.indexOf(text) + 1; j > 0 && j < lines.length && sub.length < 3 && capsLine(lines[j]) && !PAGED.test(lines[j]); j++) sub.push(lines[j]);
    return { ...e, sub: sub.join(' ') };
  }).filter(e => e.label);
  const found = [];
  let from = end + 1;
  for (const e of entries) {
    const banner = !e.sub && e.label.match(BANNER), key = flat(e.sub || e.label);
    let at = null;
    for (let i = from; i < pages.length && at == null; i++) {
      const top = pages[i].slice(0, 8);
      if (top.some(l => flat(l) === key) || (!banner && key.length >= 8 && flat(top.join(' ')).includes(key.slice(0, 40)))) at = i;
    }
    const offs = found.filter(f => f.at != null && f.e.page != null).map(f => f.at - f.e.page);
    if (at != null && e.page != null && offs.length >= 3 && Math.abs(at - e.page - median(offs)) > 30) at = null;
    found.push({ e, at });
    if (at != null) from = at + 1;
  }
  const offs = found.filter(f => f.at != null && f.e.page != null).map(f => f.at - f.e.page);
  const offset = offs.length ? median(offs) : null;
  let last = end;
  return found.map(({ e, at }) => {
    const guess = offset != null && e.page != null ? e.page + offset : null;
    const start = Math.min(pages.length - 1, at ?? (guess > last ? guess : last + 1));
    last = start;
    return { title: titleCase([e.label, e.sub].filter(Boolean).join(': ')).slice(0, 200), page: start, confirmed: at != null };
  });
}

const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
