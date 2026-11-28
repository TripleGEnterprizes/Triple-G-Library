// Pure functions: read a Contents page and find where each section starts.
const flat = s => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
const isContentsPage = l => [...l.slice(0, 4), ...l.slice(-3)].some(x => /^\W*(?:\w{1,6}\W+)?(?:table of )?contents(?:\W+\w{1,6})?\W*$/i.test(x.trim()));
const PAGED = /^(.{1,90}?)[\s.,·…_-]*\bpage\s*(\d\S{0,6}|[ivxl]{1,7}|[sSB]{1,2}|[^\w\s]\S{0,3})$/i;
const NUMBERED = /^(.{2,90}?)(?:\s*[.·…_]{2,}\s*|\s+)(\d{1,4}|[ivxl]{1,7})$/;
const capsLine = s => /\p{Lu}{2}/u.test(s) && s === s.toUpperCase();

export function readContents(pages) {
  const first = pages.slice(0, 60).findIndex(isContentsPage);
  if (first < 0) return { entries: [], end: -1 };
  let end = first;
  while (end + 1 < pages.length && end - first < 20 && isContentsPage(pages[end + 1])) end++;
  const lines = pages.slice(first, end + 1).flat().map(s => s.trim()).filter(s => !isContentsPage([s]));
  // Style A: "LAW 1 page 1" followed by the title in capitals. Style B: "Title ..... 12"
  const paged = lines.filter(l => PAGED.test(l)).length >= 3;
  const re = paged ? PAGED : NUMBERED, entries = [];
  lines.forEach((line, i) => {
    const m = line.match(re); if (!m) return;
    const label = m[1].replace(/[\s.,·…_-]+$/, ''), sub = [];
    if (paged) for (let j = i + 1; j < lines.length && sub.length < 3 && capsLine(lines[j]) && !re.test(lines[j]); j++) sub.push(lines[j]);
    const num = /^\d+$/.test(m[2]) ? Number(m[2]) : null;
    if (/\p{L}/u.test(label)) entries.push({ label, sub: sub.join(' '), page: num });
  });
  return { entries, end };
}

/** Confirms each entry against the pages, because printed numbers differ from PDF numbers. */
export function locateSections(pages, { entries, end }) {
  const heads = pages.map(l => flat(l.slice(0, 10).join(' ')));
  const match = (e, i) => {
    if (e.sub) return heads[i].includes(flat(e.sub).slice(0, 40));
    const key = flat(e.label);
    return pages[i].slice(0, 5).some(l => flat(l) === key) || (key.length >= 12 && heads[i].includes(key));
  };
  const found = [];
  let from = end + 1;
  for (const e of entries) {
    let at = null;
    for (let i = from; i < pages.length; i++) if (match(e, i)) { at = i; break; }
    // A match far beyond the next entries is probably a back-of-book mention
    const offs = found.filter(f => f.at != null && f.e.page != null).map(f => f.at - f.e.page);
    if (at != null && e.page != null && offs.length >= 3 && Math.abs(at - e.page - median(offs)) > 30) at = null;
    found.push({ e, at });
    if (at != null) from = at + 1;
  }
  const offs = found.filter(f => f.at != null && f.e.page != null).map(f => f.at - f.e.page);
  const offset = offs.length ? median(offs) : null;
  let last = end;
  const out = [];
  for (let k = 0; k < found.length; k++) {
    const { e, at } = found[k];
    let start = at;
    if (start == null && offset != null && e.page != null) {
      const guess = e.page + offset, next = found.slice(k + 1).find(f => f.at != null)?.at ?? pages.length;
      if (guess > last && guess < next) start = guess;
    }
    if (start == null || start <= last || start >= pages.length) continue;
    const title = [e.label, e.sub].filter(Boolean).join(': ');
    out.push({ title: title.slice(0, 200), page: start, confirmed: at != null });
    last = start;
  }
  return { sections: out, listed: entries.length };
}
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
