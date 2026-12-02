// Finds quoted speech in a chapter, guesses who says each line, and cuts the chapter into pieces with a voice each.
// The guess uses only the text around each quote, so it is sometimes wrong: the reader can correct any line.
import { splitText } from './speech.js';

const VERBS = 'said|says|asked|asks|replied|replies|answered|whispered|shouted|cried|called|muttered|murmured|added|exclaimed|continued|demanded|snapped|sighed|laughed|growled|yelled|declared|suggested|explained|insisted|warned|begged|told|thought';
const NAME = "(?:(?:Mr|Mrs|Ms|Dr|Miss|Sir|Lady|Lord|Captain|Professor)\\.?\\s+)?[A-Z][a-z]+(?:\\s[A-Z][a-z]+)?";
const NOT_NAMES = new Set('He She They It We You I The A An And But Then There Here This That What Who When Where Why How His Her Their Its My Your Our So As If Now Yes No Oh Well'.split(' '));
const BEFORE = new RegExp(`(${NAME})\\s+(?:\\w+ly\\s+)?(?:${VERBS})\\W*$`), BEFORE_REV = new RegExp(`(?:${VERBS})\\s+(${NAME})\\W*$`);
const AFTER = new RegExp(`^\\W{0,3}(?:(?:${VERBS})\\s+(${NAME})|(${NAME})\\s+(?:\\w+ly\\s+)?(?:${VERBS}))\\b`), AFTER_PRONOUN = new RegExp(`^\\W{0,3}(?:he|she|they)\\s+(?:\\w+ly\\s+)?(?:${VERBS})\\b`, 'i');

const clean = n => {
  const name = n?.replace(/\s+/g, ' ').trim();
  return name && !NOT_NAMES.has(name.split(' ')[0]) ? name : null;
};

/** Cuts a chapter into narration and quoted lines. Each line gets a number n and a guessed speaker (null = narrator). */
export function parse(text) {
  const parts = [], quote = /[“"]([^”"]{1,800})[”"]/g;
  let last = 0, m;
  while ((m = quote.exec(text))) {
    if (m.index > last) parts.push({ narration: text.slice(last, m.index) });
    parts.push({ line: m[1].trim() });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ narration: text.slice(last) });
  const lines = [];
  let previous = null, before = null; // before = who spoke the line before that, for taking turns
  parts.forEach((p, i) => {
    if (p.line == null) return;
    const behind = parts[i - 1]?.narration ?? '', ahead = parts[i + 1]?.narration ?? '';
    const tail = behind.split(/[.!?]\s+/).at(-1) ?? '', head = ahead.split(/\n|[.!?]\s+/)[0] ?? '';
    let speaker = null, how = 'none';
    const named = clean(AFTER.exec(head)?.slice(1).find(Boolean)) || clean((BEFORE.exec(tail) || BEFORE_REV.exec(tail))?.[1]);
    if (named) { speaker = named; how = 'named'; }
    else if (AFTER_PRONOUN.test(head) && previous) { speaker = previous; how = 'pronoun'; }
    else if (lines.at(-1)?.at === i - 2) {
      const last = lines.at(-1), rest = behind.replace(/^[^.!?\n]*[.!?]?/, '');
      if (!rest.trim() && behind.trim() && !/\n\s*\n/.test(behind) && last.speaker) { speaker = last.speaker; how = 'same'; } // the same person goes on talking
      else if (!rest.trim() && /\n\s*\n|^\s*$/.test(behind) && before) { speaker = before; how = 'turn'; } // a new paragraph of dialogue: the other person
    }
    const n = lines.length;
    lines.push({ n, text: p.line, speaker, how, at: i });
    if (speaker && speaker !== previous) { before = previous; previous = speaker; }
  });
  return { parts, lines };
}

/** Who speaks each line once the reader's corrections are applied. fixes: { lineNumber: name, '' meaning the narrator }. */
export function speakers(lines, fixes = {}) {
  return lines.map(l => (l.n in fixes ? fixes[l.n] || null : l.speaker));
}

/** The characters found, most lines first. */
export function cast(lines, fixes = {}) {
  const counts = new Map();
  for (const s of speakers(lines, fixes)) if (s) counts.set(s, (counts.get(s) || 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** A voice for every character that does not have one yet, never the narrator's. voices: { name: voice }. */
export function assign(names, voices, available, narrator) {
  const pool = available.filter(v => v !== narrator), out = { ...voices };
  let i = Object.keys(out).length;
  for (const name of names) if (!out[name] && pool.length) out[name] = pool[i++ % pool.length];
  return out;
}

/** The chapter as short pieces, each with the voice that reads it. plan: { narrator, voices: { name: voice }, fixes }. */
export function voicedPieces(text, plan) {
  const { parts, lines } = parse(text), who = speakers(lines, plan.fixes);
  const out = [];
  let n = 0;
  for (const p of parts) {
    const speaker = p.line != null ? who[n++] : null, voice = (speaker && plan.voices?.[speaker]) || plan.narrator;
    for (const t of splitText(p.line ?? p.narration)) out.push({ text: t, voice });
  }
  return out.reduce((all, piece) => { // neighbours with the same voice join up when they still fit
    const last = all.at(-1);
    if (last && last.voice === piece.voice && last.text.length + piece.text.length < 300) last.text += ' ' + piece.text; else all.push({ ...piece });
    return all;
  }, []);
}

/** Short name for a plan, so parts made with other voices are never reused. */
export function signature(plan) {
  const s = JSON.stringify([plan.narrator, Object.entries(plan.voices || {}).sort(), Object.entries(plan.fixes || {}).sort()]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return 'c' + (h >>> 0).toString(36);
}
