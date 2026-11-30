// Which book page is being read aloud. Reading time is taken to be even across the chapter's letters.
const flat = s => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
const PROBE = 24;

/** text: the chapter as it is read aloud. pages: the text of each of its PDF pages, in order.
 *  Returns where each page begins, as a share of the chapter from 0 to 1. Pages whose words
 *  cannot be matched (a picture, or a scanned page) are spaced evenly between their neighbours. */
export function pageStarts(text, pages) {
  const all = flat(text), at = pages.map((_, i) => i ? null : 0);
  let from = 0;
  for (let i = 1; i < pages.length; i++) {
    const page = flat(pages[i]);
    // Try a few places down the page: its first line is often a header that is not read out
    for (let o = 0; o + PROBE <= page.length && o <= 600 && at[i] == null; o += 40) {
      const hit = all.indexOf(page.slice(o, o + PROBE), from);
      // A match far beyond a page's length ahead is a repeated phrase
      if (hit >= 0 && hit - from < 12000) { at[i] = Math.max(from, hit - o); from = at[i]; }
    }
  }
  for (let i = 1; i < at.length; i++) {
    if (at[i] != null) continue;
    let j = i; while (j < at.length && at[j] == null) j++;
    const a = at[i - 1], b = j < at.length ? at[j] : all.length;
    for (let k = i; k < j; k++) at[k] = a + (b - a) * (k - i + 1) / (j - i + 1);
  }
  return at.map(n => all.length ? n / all.length : 0);
}

/** Index of the page being read at this share of the audio. */
export function pageAt(starts, share) {
  let i = 0;
  while (i + 1 < starts.length && starts[i + 1] <= share) i++;
  return i;
}
