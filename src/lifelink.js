// Owner-only link to Triple G Life: a finished listening session ticks the Reading habit
// (and the Bible habit for a Bible). Design: HQ item i202612121312-library-reading-to-life.
//
// Inert unless all three are set on the Worker: LIFE_LINK_URL (the Life check-ins function address),
// LIFE_LINK_USER (the owner's Library user id) and LIFE_LINK_KEY (a Worker secret, never in code or chat).
// Only the owner's own reading is ever sent, and only: reference number, book title, kind, date, minutes,
// chapters. No text, no notes.
export const readingKind = title => (/\bbible\b/i.test(String(title || '')) ? 'bible' : 'reading');

const isDate = d => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, day));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
};

/** The log a reader's device sends: { minutes, date, at, rev } for chapter `chapter`. Returns the event for Life, or null. */
export function lifeEvent(book, chapter, b, now = Date.now(), chapterTitle = '') {
  if (!book || !Number.isInteger(chapter) || chapter < 0) return null;
  const minutes = Math.round(Number(b && b.minutes));
  if (!(minutes >= 1 && minutes <= 600) || !isDate(b.date) || !Number.isInteger(b.at) || b.at > now + 60000) return null;
  // A phone that was offline can catch up, but not for old days
  const day = Date.parse(b.date + 'T00:00:00Z');
  if (day < now - 3 * 86400000 - 86400000 || day > now + 2 * 86400000) return null;
  return { sessionId: `lib-${String(book.id).slice(0, 8)}-${chapter}-${b.at}`, kind: readingKind(book.title), title: String(book.title || '').trim().slice(0, 200) || undefined, ...String(chapterTitle || '').trim() && { label: String(chapterTitle).trim().slice(0, 80) }, group: `lib-${String(book.id).slice(0, 8)}-${b.date}`, date: b.date, minutes, chapters: 1 };
}

/** Sends one event to Life. Returns 'sent', 'skipped' (not set up, not the owner, or Life refused for good) or 'retry'. */
export async function sendToLife(env, user, event, fetcher = fetch) {
  if (!event || !env.LIFE_LINK_URL || !env.LIFE_LINK_KEY || !env.LIFE_LINK_USER || user !== env.LIFE_LINK_USER) return 'skipped';
  let res;
  try {
    res = await fetcher(String(env.LIFE_LINK_URL).replace(/\/+$/, '') + '/library/checkin', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-library-key': env.LIFE_LINK_KEY }, body: JSON.stringify(event),
    });
  } catch { return 'retry'; }
  if (res.ok) return 'sent';
  return res.status >= 500 || res.status === 429 ? 'retry' : 'skipped';
}
