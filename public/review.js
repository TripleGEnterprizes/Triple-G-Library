// Decides which questions may count toward a score: only ones a person has checked.
import { locate } from './quote.js';

/** The same question gets the same name on every device: its kind, wording and right answer. */
export function qkey(q) {
  const s = `${q.from}|${q.question}|${q.options[q.answer]}`.toLowerCase().replace(/\s+/g, ' ');
  let a = 0x811c9dc5, b = 0x1000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); }
  return [a, b].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

const WORDS = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
const numbers = s => (s.toLowerCase().replace(/(\d),(?=\d{3})/g, '$1').replace(new RegExp(`\\b(${WORDS.slice(2).join('|')})\\b`, 'g'), w => WORDS.indexOf(w)).match(/\d+(?:\.\d+)?/g) || []);
const COMMON = new Set('the and for her his she they them their this that these those with without not cannot can may must need needs only before after from into over under any all are was were will would should could has have had does did its but yet than then when what which who whom how why where while because rule applies apply following'.split(' '));
const stems = s => (s.toLowerCase().match(/\p{L}{3,}/gu) || []).filter(w => !COMMON.has(w)).map(w => w.slice(0, 5));
const share = (words, within) => { const has = new Set(stems(within)); return words.length ? words.filter(w => has.has(w)).length / words.length : 1; };

/** Whether an AI question and its answer can be found in the chapter. Returns '' if so, or what is missing.
 *  It compares words and amounts, not meaning, which is why a person still checks. */
export function notInBook(q, chapter) {
  const correct = q.options[q.answer], place = locate(chapter, q.quote || '');
  if (!place) return 'Its source sentence is not in the chapter.';
  const known = new Set(numbers(chapter)), missing = [...new Set(numbers(`${q.question} ${correct}`).filter(n => !known.has(n)))];
  if (missing.length) return `The chapter never mentions ${missing.join(', ')}.`;
  // The answer must be backed by the text around its source, and the question must be about this chapter
  if (share(stems(correct), chapter.slice(Math.max(0, place.start - 500), place.end + 500)) < 0.6) return 'The answer’s wording is not in the passage it quotes.';
  return share(stems(q.question), chapter) < 0.4 ? 'Much of the question is not in the chapter.' : '';
}

/** The sentences of the chapter that best match a question, for the person checking it. */
export function closest(q, chapter) {
  const wanted = new Set(stems(`${q.question} ${q.options[q.answer]} ${q.why || ''}`));
  const lines = chapter.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+/g) || [];
  let best = '', score = 0;
  lines.forEach((_, i) => {
    const passage = lines.slice(i, i + 2).join('').trim(), n = new Set(stems(passage).filter(w => wanted.has(w))).size;
    if (n > score) { score = n; best = passage; }
  });
  return best.slice(0, 600);
}

/** A question in a safe shape for saving, or null. */
export function tidyQuestion(q) {
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const question = text(q?.question, 700), options = Array.isArray(q?.options) ? q.options.map(o => text(o, 300)) : [];
  if (!question || options.length < 2 || options.length > 5 || options.some(o => !o) || new Set(options.map(o => o.toLowerCase())).size !== options.length) return null;
  if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= options.length || !['ai', 'book', 'fill'].includes(q.from)) return null;
  return { question, options, answer: q.answer, from: q.from, why: text(q.why, 800), ...q.quote && { quote: text(q.quote, 700) }, ...q.test && { test: text(q.test, 80) } };
}

/** Sorts questions by what has been decided. Approved ones come back as the checked wording. */
export function sort(questions, reviews = {}) {
  const out = { approved: [], waiting: [], flagged: [] };
  for (const q of questions) {
    const key = q.key || qkey(q), r = reviews[key];
    if (r?.status === 'approved' && r.question) out.approved.push({ ...r.question, key });
    else if (r?.status === 'flagged') out.flagged.push({ ...(r.question || q), key, problem: q.problem });
    else if (r?.status !== 'removed') out.waiting.push({ ...q, key });
  }
  return out;
}
