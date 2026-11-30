// Draws course lessons and quizzes. Quizzes are marked on the device, so they work offline.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (textContent, className, onclick) => el('button', { type: 'button', className: 'btn ' + className, textContent, onclick });

export function shuffled(list, random = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const scoreText = s => !s ? '' : s.best === 100 ? `Learned: every question answered correctly. Last first try ${s.score} of ${s.total}.`
  : `Not learned yet. Last first try ${s.score} of ${s.total}. Best ${s.best}%.`;

/** The same question with its answers in a new order, so a retry tests the answer and not its position. */
export function reordered(q, random = Math.random) {
  // "Both A and B" only makes sense in the printed order
  if (q.options.some(o => /\b(all|none|both|neither) of the (above|these)\b|\b(both|neither) [A-E]\b|\b[A-E] (and|or) [A-E]\b/.test(o))) return q;
  const order = shuffled(q.options.map((_, i) => i), random);
  return { ...q, options: order.map(i => q.options[i]), answer: order.indexOf(q.answer) };
}

/** A fresh mixed set for one module: the book's own questions, fill-ins and AI situations. */
export function mixed({ ai = [], book = [], fill = [] }, size = 20, random = Math.random) {
  const piles = [book, fill, ai].map(p => shuffled(p, random)), first = [9, 5, 6].map(n => Math.round(n * size / 20));
  const out = piles.flatMap((p, i) => p.splice(0, first[i]));
  // Kinds that run short are made up from the others
  for (const p of piles) out.push(...p.splice(0, Math.max(0, size - out.length)));
  return shuffled(out.slice(0, size), random).map(q => reordered(q, random));
}
const origin = q => q.from === 'book' ? `From the book's own questions${q.test ? `, ${q.test}` : ''}.`
  : q.from === 'fill' ? 'Built from this sentence in the chapter:' : q.quote ? 'AI question. Its sentence from the chapter:' : '';

/** Takes turns between the lessons, so every module is in the course test. */
export function testQuestions(lessons, random = Math.random) {
  const piles = lessons.map(l => shuffled(l, random)), want = Math.min(40, Math.max(20, piles.length * 2)), out = [];
  for (let i = 0; out.length < want && piles.some(p => p[i]); i++) for (const p of piles) if (p[i] && out.length < want) out.push(p[i]);
  return shuffled(out, random);
}

/** Missed questions come back until each has been answered correctly.
 *  onScore(firstTry, total, learned) is called after the first try and again once everything is learned.
 *  another(), if given, picks a new set to try afterwards. */
export function quiz(questions, onScore, another) {
  const total = questions.length;
  let first;
  const round = asked => {
    const result = el('p', { className: 'result', role: 'status' });
    const sets = asked.map((q, n) => el('fieldset', {}, el('legend', { textContent: `${n + 1}. ${q.question}` }),
      ...q.options.map((o, i) => el('label', { className: 'tick' }, el('input', { type: 'radio', name: 'q' + n, value: i, required: true }), el('span', { textContent: o })))));
    const check = el('button', { type: 'submit', className: 'btn primary big', textContent: 'Check answers' });
    const form = el('form', { className: 'quiz' }, ...sets, result, check);
    form.onsubmit = e => {
      e.preventDefault();
      const missed = [];
      sets.forEach((set, n) => {
        const q = asked[n], inputs = [...set.querySelectorAll('input')], picked = inputs.findIndex(i => i.checked), right = picked === q.answer;
        if (!right) missed.push(q);
        inputs.forEach(i => { i.disabled = true; });
        set.append(el('p', { className: right ? 'right' : 'wrong', textContent: `${right ? 'Correct.' : `Not quite. The answer is: ${q.options[q.answer]}.`} ${q.why || ''}` }),
          ...(origin(q) ? [el('p', { className: 'note', textContent: origin(q) })] : []),
          ...(q.quote ? [el('blockquote', { textContent: q.quote })] : []));
      });
      check.hidden = true;
      const initial = first === undefined;
      if (initial) first = asked.length - missed.length;
      if (!missed.length) {
        result.textContent = initial ? `All ${total} correct on the first try. Learned.` : `Learned. You have now answered all ${total} correctly.`;
        form.append(button(another ? 'Try another set' : 'Start again', 'big', () => {
          const next = quiz(another ? another() : questions, onScore, another);
          form.replaceWith(next); next.scrollIntoView({ block: 'start' });
        }));
        onScore(first, total, true);
        return;
      }
      result.textContent = `${asked.length - missed.length} of ${asked.length} correct. ${missed.length} left to learn: read why, then retry.`;
      form.append(button(`Retry ${missed.length === 1 ? 'the missed question' : `the ${missed.length} missed questions`}`, 'primary big', () => {
        const next = round(shuffled(missed).map(q => reordered(q)));
        form.replaceWith(next); next.scrollIntoView({ block: 'start' });
      }));
      if (initial) onScore(first, total, false);
    };
    return form;
  };
  return round(questions);
}

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** The ways to be quizzed on one module. bank: {book, fill, tests}, or null while the book is being read. */
function quizzes(data, scores, bank, save) {
  if (!bank) return [el('p', { className: 'note', textContent: 'Reading the book for its questions…' })];
  const pile = { ai: data?.questions || [], book: bank.book || [], fill: bank.fill || [] };
  const total = pile.ai.length + pile.book.length + pile.fill.length, out = [];
  if (bank.failed) out.push(el('p', { className: 'note', textContent: "The book's own questions need a connection, or the book downloaded. Open it again to retry." }));
  const scored = (key, label, questions, another) => {
    const saved = el('p', { className: 'note', textContent: scoreText(scores[key]) });
    const start = button(label, 'primary', () => start.replaceWith(quiz(questions(), (n, of, learned) => { saved.textContent = scoreText(save(key, n, of, learned)); }, another)));
    return [saved, start];
  };
  if (total) {
    const size = Math.min(20, total), kinds = [pile.book.length && `${pile.book.length} from the book's own questions`, pile.fill.length && count(pile.fill.length, 'fill-in'), pile.ai.length && `${pile.ai.length} written by AI`].filter(Boolean);
    out.push(el('p', { className: 'note', textContent: `${count(total, 'question')} for this module: ${kinds.join(', ')}.` }),
      ...scored(bank.key, `Take the quiz (${count(size, 'question')})`, () => mixed(pile), total > size ? () => mixed(pile) : null));
    if (pile.book.length > size) {
      const every = button(`Practice all ${pile.book.length} book questions (not scored)`, 'link', () => every.replaceWith(quiz(shuffled(pile.book).map(q => reordered(q)), () => {})));
      out.push(every);
    }
  }
  if (bank.tests?.length) out.push(el('h4', { textContent: "The book's practice tests" }),
    ...bank.tests.flatMap(t => scored(t.key, `${t.name} (${count(t.questions.length, 'question')})`, () => t.questions)));
  return out;
}

/** actions: {create(), replace(), score(key, first, total, learned)}; create and replace are omitted when not possible. */
export function lesson(data, scores, bank, actions) {
  const questions = quizzes(data, scores, bank, actions.score);
  if (!data) {
    // A chapter that is itself the practice tests needs no lesson
    if (bank?.tests?.length) return questions;
    if (!actions.create) return [el('p', { className: 'note', textContent: 'No lesson for this module yet. Reconnect to create one.' }), ...questions];
    return [el('p', { className: 'note', textContent: 'Cloudflare AI writes a short lesson and situation questions from this chapter, then checks each answer against it. Everyone shares it.' }), button('Create lesson', 'primary', actions.create), ...questions];
  }
  const checked = data.questions.every(q => q.quote);
  const untested = checked ? data.points.filter((_, i) => !data.questions.some(q => q.point === i)) : [];
  return [
    ...data.summary.split(/\n+/).map(textContent => el('p', { textContent })),
    el('h4', { textContent: 'Key points' }), el('ul', {}, ...data.points.map(textContent => el('li', { textContent }))),
    ...(untested.length ? [el('p', { className: 'note', textContent: `Study these yourself, as no AI question passed the checks for them: ${untested.join('; ')}` })] : []),
    el('p', { className: 'note', textContent: checked ? 'Lesson and AI questions written by AI. Each AI answer was checked a second time against the chapter.' : 'Written by AI before answers were checked against the chapter. Write a new lesson for checked, harder AI questions.' }),
    ...questions, ...(actions.replace ? [button('Write a new lesson', 'link', actions.replace)] : []),
  ];
}
