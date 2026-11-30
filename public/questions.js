// Quiz questions taken straight from a book's own text, without AI. Runs on the device, so it is free and works offline.
const squash = s => s.replace(/\s+/g, ' ').trim();
const key = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// ---- The book's own questions ----
const OPTION = /^\s*([A-E])\s?[.)]\s*(\S.*)$/, NUMBERED = /^\s*(\d{1,3})\s?[.)]\s*(\S.*)$/;
const HEADING = /^\s*((?:practice|sample|mock)\s+(?:test|exam|quiz)\s*#?\s*\d+)\b/i;

/** Finds numbered multiple-choice questions that are printed with their answers.
 *  Returns [{question, options, answer, why, test}]. Anything unclear is left out. */
export function bookQuestions(text) {
  const parts = text.replace(/correct\s+answer\s*:/gi, '\n\u0001').split('\u0001');
  const found = [];
  let test = null, open = null;
  parts.forEach((part, p) => {
    let lines = part.split('\n');
    if (open) {
      // After the marker: the answer's letter and words, then perhaps an explanation, then the next question
      let next = lines.findIndex((l, i) => i > 0 && (NUMBERED.test(l) || HEADING.test(l)));
      if (p === parts.length - 1 || next < 0) next = lines.length;
      const mine = lines.slice(0, next).join('\n');
      const [given, ...rest] = mine.split(/explanation\s*:/i);
      const letter = given.match(/^\s*([A-E])(?![\p{L}])/u)?.[1];
      const answer = open.letters.indexOf(letter);
      const words = key(given.replace(/^\s*[A-E]\s?[.)]?/, ''));
      // The words after the letter must not belong to a different option
      const other = open.options.findIndex((o, i) => i !== answer && key(o) === words);
      if (answer >= 0 && other < 0) found.push({ question: open.question, options: open.options, answer, why: squash(rest.join(' ')).slice(0, 700), test: open.test });
      lines = lines.slice(next);
      open = null;
    }
    if (p === parts.length - 1) return;
    let a = -1;
    for (let i = lines.length - 1; i >= 0 && a < 0; i--) if (OPTION.exec(lines[i])?.[1] === 'A') a = i;
    let q = -1;
    for (let i = a - 1; i >= 0 && i >= a - 8 && q < 0; i--) if (NUMBERED.test(lines[i])) q = i;
    for (const l of lines.slice(0, q < 0 ? lines.length : q)) test = l.match(HEADING)?.[1].replace(/\s+/g, ' ') || test;
    if (q < 0) return;
    const question = squash([lines[q].match(NUMBERED)[2], ...lines.slice(q + 1, a)].join(' '));
    const letters = [], options = [];
    for (const l of lines.slice(a)) {
      const m = OPTION.exec(l);
      if (m && m[1] === 'ABCDE'[letters.length]) { letters.push(m[1]); options.push(m[2]); }
      else if (l.trim() && options.length) options[options.length - 1] += ' ' + l;
    }
    const clean = options.map(squash);
    if (question.length > 11 && clean.length >= 2 && clean.every(o => o && o.length < 300) && new Set(clean.map(key)).size === clean.length)
      open = { question, letters, options: clean, test };
  });
  return found;
}

// ---- Which module a question belongs to ----
const COMMON = new Set('a an and are as at be been by can do does for from has have if in into is it its may must not of on or should such than that the their them then there these they this to was what when where which while who why will with would you your following primary purpose best used during under'.split(' '));
const words = s => (s.toLowerCase().match(/\p{L}{3,}|\d+/gu) || []).filter(w => !COMMON.has(w)).map(w => (w.length > 4 ? w.replace(/(?:ies|es|s)$/, '') : w));
// Opening, closing and summary chapters repeat what other modules teach, so questions do not belong to them
const NOT_TAUGHT = /^(front matter|contents|index|glossary|about the author|acknowledge?ments)\b|^introduction$|^conclusion\b|\b(key concepts|key takeaways|summary|review|exam prep\w*)\b/i;

/** chapters: [{idx, title, text}]. Puts each book question with the chapter whose text matches it best.
 *  Returns {idx: [questions]}. */
export function byModule(questions, chapters) {
  const pieces = [];
  for (const c of chapters) {
    if (NOT_TAUGHT.test(c.title) || bookQuestions(c.text).length >= 5) continue;
    for (let from = 0; from < c.text.length; from += 1000) pieces.push({ idx: c.idx, has: new Set(words(c.text.slice(from, from + 1500))) });
  }
  const seen = new Map();
  for (const p of pieces) for (const w of p.has) seen.set(w, (seen.get(w) || 0) + 1);
  const out = {};
  for (const q of questions) {
    const asked = [...new Set(words(`${q.question} ${q.options[q.answer]} ${q.why}`))];
    const weight = w => Math.log(1 + pieces.length / (seen.get(w) || pieces.length));
    const all = asked.reduce((n, w) => n + weight(w), 0);
    let best = null, score = 0;
    for (const p of pieces) {
      const n = asked.reduce((sum, w) => sum + (p.has.has(w) ? weight(w) : 0), 0);
      if (n > score) { score = n; best = p; }
    }
    // A question the chapters barely mention is only asked in the practice tests
    if (best && score >= all * 0.35) (out[best.idx] ||= []).push(q);
  }
  return out;
}

// ---- Fill-in questions: numbers, limits and key terms ----
const UNITS = ['statute miles?', 'nautical miles?', 'miles per hour', 'calendar months?', 'calendar days?', 'business days?', 'feet', 'foot', 'ft', 'miles?', 'mph', 'knots?', 'pounds?', 'lbs?', 'kilograms?', 'grams?', 'meters?', 'kilometers?', 'inches', 'years?', 'months?', 'weeks?', 'days?', 'hours?', 'minutes?', 'seconds?', 'percent', '%', 'degrees?', 'dollars', 'volts?', 'watts?', 'gallons?', 'liters?'];
const WORDS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const VALUE = new RegExp(`(?<![\\p{L}\\p{N}.,/-])(\\d[\\d,]*(?:\\.\\d+)?|${WORDS.join('|')})([ -]?)(${UNITS.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
const kindOf = unit => unit.toLowerCase().replace(/^(feet|foot|ft)$/, 'ft').replace(/^(lbs?|pounds?)$/, 'lb').replace(/^(miles per hour)$/, 'mph').replace(/^percent$/, '%').replace(/s$/, '');
// A short line in title case is a heading, not the start of the sentence under it
const HEADLINE = /^[ \t]*(?=.{1,60}$)(?:(?:\p{Lu}[\p{L}\d'’-]*|\d+:?|of|and|the|to|for|in|on|a|&)[ :]*){1,7}$(?=\n\s*\p{Lu})/gmu;
const sentences = text => text.replace(/-\n(?=\p{Ll})/gu, '').replace(HEADLINE, '$&\n').split(/\n(?=\s*(?:[•●▪*–-]\s|\d{1,3}[.)]\s|[A-E][.)]\s))|(?<=[.!?])\s+(?=[\p{Lu}•●])|\n\s*\n/u)
  .map(s => squash(s).replace(/^(?:[•●▪*–-]|\d{1,3}[.)])\s*/, ''))
  .filter(s => s.length >= 40 && s.length <= 280 && /^[\p{Lu}\d“"]/u.test(s) && /[.!]["”)]?$/.test(s) && !/correct answer|explanation:|\?/i.test(s));

function values(sentence) {
  return [...sentence.matchAll(VALUE)].map(m => {
    const word = WORDS.indexOf(m[1].toLowerCase());
    return { at: m.index, text: m[0], number: word >= 0 ? word + 1 : Number(m[1].replace(/,/g, '')), raw: m[1], join: m[2], unit: m[3], kind: kindOf(m[3]) };
  });
}
/** Wrong amounts written the same way as the right one: others the book uses with that unit, then near misses. */
function wrongAmounts(right, sentence, pool, random) {
  const taken = new Set([right.number, ...(sentence.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(n => Number(n.replace(/,/g, '')))]);
  const near = [0.5, 2, 1.5, 3, 0.75, 4].map(f => (right.number <= 12 ? Math.round(right.number * f) : Math.round(right.number * f / 5) * 5));
  if (right.number <= 12) near.push(right.number + 1, right.number - 1, right.number + 2);
  const mix = list => [...new Set(list)].map(n => [random(), n]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const used = (pool.get(right.kind) || []).filter(n => n >= right.number / 5 && n <= right.number * 5);
  const picked = [];
  for (const n of [...mix(used).slice(0, 2), ...mix(near)]) {
    if (picked.length < 3 && n > 0 && !taken.has(n) && !picked.includes(n) && !(right.kind === '%' && n > 100)) picked.push(n);
  }
  return picked.map(n => {
    const shown = WORDS.includes(right.raw.toLowerCase()) && WORDS[n - 1] ? WORDS[n - 1] : n.toLocaleString('en-US');
    let unit = right.unit;
    // "1 hour", "2 hours"
    if (right.join !== '-' && !/^(ft|mph|%|percent|feet|foot|lbs?)$/i.test(unit)) unit = unit.replace(/s$/i, '') + (n === 1 ? '' : unit.toLowerCase() === 'inches' ? '' : 's');
    return `${shown}${right.join}${unit}`;
  });
}

// "Class B Airspace: Surrounds the nation's busiest airports and ..."
const TERM = /^\s*(?:(?:[•●▪*–-]|\d{1,2}[.)])\s*)?(\p{Lu}[\p{L}\d'’() /-]{2,48}?)\s*:\s+(\p{Lu}.*)$/u;
const LABEL = /^\p{Lu}\p{Ll}+ing\b|^(example|real.world|scenario|note|tip|answer|correct|explanation|chapter|practice|summary|conclusion|introduction|question|step|case|figure|table|key|important|warning|remember|situation|action|outcome|solution|challenge|response|lesson|objective|goal)\b|\b(example|scenario|tips?|overview)$/iu;
/** Terms a book sets out followed by what they mean. Returns Map of term to {term, meaning, quote}. */
function terms(text) {
  const out = new Map(), lines = text.split('\n');
  lines.forEach((line, i) => {
    const m = line.match(TERM);
    if (!m) return;
    const term = squash(m[1]), name = key(term);
    if (term.split(' ').length > 6 || LABEL.test(term) || out.has(name)) return;
    // The meaning is the first sentence, which may run over the next few lines
    let rest = m[2];
    for (let n = i + 1; n < i + 5 && n < lines.length && !/[.!?]["”)]?(\s|$)/.test(rest) && !TERM.test(lines[n]); n++) rest = `${rest.replace(/(\p{L})-$/u, '$1\u0002')} ${lines[n].trim()}`;
    const meaning = squash(rest.replace(/\u0002 /g, '')).match(/^.*?[.!?]["”)]?(?=\s|$)/)?.[0];
    if (meaning && meaning.length >= 45 && meaning.length <= 260) out.set(name, { term, meaning, quote: `${term}: ${meaning}` });
  });
  return out;
}
/** The meaning with the term's own words blanked, or nothing if too little would be left to go on. */
function hidden(term, meaning) {
  const own = (term.match(/[\p{L}\d]{3,}/gu) || []).filter(w => !COMMON.has(w.toLowerCase()));
  const shown = own.reduce((m, w) => m.replace(new RegExp(`(?<![\\p{L}])${w.replace(/(?:es|s)$/i, '')}(?:es|s)?(?![\\p{L}])`, 'giu'), '_____'), meaning);
  // One blank for words that sit together, so the count of blanks hints at nothing
  const joined = shown.replace(/_____(?:[ -]+_____)+/g, '_____');
  return (joined.match(/_____/g) || []).length <= 3 ? joined : null;
}

/** "Real-Time Data" and "Real-Time Updates" are too alike to be choices together. A shared last word
 *  ("Box Kite", "Delta Kite") or a difference of one letter ("Class B Airspace", "Class C Airspace") is fine. */
function alike(a, b) {
  const [x, y] = [a, b].map(t => t.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const shared = x.filter((w, i) => w.length >= 4 && y.includes(w) && (i < x.length - 1 || y.indexOf(w) < y.length - 1));
  return shared.length > 0 && [...x.filter(w => !y.includes(w)), ...y.filter(w => !x.includes(w))].some(w => w.length > 2);
}

/** Questions for one chapter. book is all the text, used to find believable wrong answers. */
export function fillQuestions(chapter, book = chapter, random = Math.random) {
  const pool = new Map();
  for (const v of values(squash(book))) pool.set(v.kind, [...(pool.get(v.kind) || []), v.number]);
  const make = (question, correct, wrong, quote, why = '') => {
    const answer = Math.floor(random() * 4), options = [...wrong];
    options.splice(answer, 0, correct);
    return { question, options, answer, why, quote, from: 'fill' };
  };
  const out = [], used = new Set();
  for (const s of sentences(chapter)) {
    // Amounts in made-up stories are not facts to learn
    if (/\b(suppose|envision|imagine|scenario|real.world example|let's say|picture this)\b/i.test(s)) continue;
    const here = values(s);
    // One question a sentence, on an amount that appears once in it
    const v = here.find(x => here.filter(y => y.kind === x.kind && y.number === x.number).length === 1);
    if (!v || used.has(`${v.number} ${v.kind} ${key(s).slice(0, 40)}`) || used.has(key(s))) continue;
    const wrong = wrongAmounts(v, s, pool, random);
    if (wrong.length < 3) continue;
    used.add(key(s));
    // "55 pounds (25 kilograms)" would give the answer away
    const after = s.slice(v.at + v.text.length).replace(/^\s*\([^()]*\d[^()]*\)/, '');
    out.push(make(`Fill in the blank: ${s.slice(0, v.at)}_____${after}`, v.text, wrong, s));
  }
  const own = terms(chapter), every = terms(book);
  for (const [name, { term, meaning, quote }] of own) {
    const shown = hidden(term, meaning);
    // Wrong answers come from this chapter first, and from terms that share a word, so they take knowing
    const parts = new Set(words(term));
    const others = [...every].filter(([k]) => k !== name && !k.includes(name) && !name.includes(k))
      .map(([k, t]) => ({ term: t.term, rank: (words(t.term).some(w => parts.has(w)) ? 0 : 2) + (own.has(k) ? 0 : 1) + random() }))
      .sort((a, b) => a.rank - b.rank)
      .reduce((picked, t) => (picked.length < 3 && ![term, ...picked.map(p => p.term)].some(p => alike(p, t.term)) ? [...picked, t] : picked), []);
    if (shown && others.length === 3) out.push(make(`Which of these does the book describe this way? “${shown}”`, term, others.map(o => o.term), quote));
  }
  return out;
}

/** Everything a course can ask from its own text. chapters: [{idx, title, text}].
 *  Returns {modules: {idx: {book, fill}}, tests: [{idx, name, questions}]}. */
export function courseQuestions(chapters, random = Math.random) {
  const read = chapters.map(c => ({ ...c, asked: bookQuestions(c.text) }));
  // A chapter that is mostly questions is a source of them, not something to fill in
  const sources = read.filter(c => c.asked.length >= 5), teaching = read.filter(c => c.asked.length < 5);
  const all = teaching.map(c => c.text).join('\n');
  // Books often print a question in more than one test; a module asks it once
  const once = new Map(read.flatMap(c => c.asked).map(q => [key(q.question + q.options[q.answer]), { ...q, from: 'book' }]));
  const placed = byModule([...once.values()], chapters);
  const modules = {};
  for (const c of read) {
    // A few questions at the end of a chapter belong to that chapter
    const own = c.asked.length && c.asked.length < 5 ? c.asked.map(q => ({ ...q, from: 'book' })) : [];
    const skip = sources.includes(c) || /^(front matter|contents|index)\b/i.test(c.title);
    modules[c.idx] = { book: [...own, ...(placed[c.idx] || []).filter(q => !own.some(o => o.question === q.question))], fill: skip ? [] : fillQuestions(c.text, all, random) };
  }
  const tests = sources.flatMap(c => [...new Set(c.asked.map(q => q.test))].map(name => ({ idx: c.idx, name: name || 'All the questions',
    questions: c.asked.filter(q => q.test === name).map(q => ({ ...q, from: 'book' })) })));
  return { modules, tests };
}
