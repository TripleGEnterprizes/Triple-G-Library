// Draws course lessons and quizzes. Quizzes are marked on the device, so they work offline.
import { sort } from './review.js';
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
 *  report(question), if given, takes a doubtful question out of scoring.
 *  onScore(firstTry, total, learned) is called after the first try and again once everything is learned.
 *  another(), if given, picks a new set to try afterwards. */
export function quiz(questions, onScore, another, report) {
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
          ...(q.quote ? [el('blockquote', { textContent: q.quote })] : []),
          ...(report ? [button('Report this question', 'link', e => {
            e.target.disabled = true; e.target.textContent = 'Reported. It no longer counts until it is checked.';
            report(q);
          })] : []));
      });
      check.hidden = true;
      const initial = first === undefined;
      if (initial) first = asked.length - missed.length;
      if (!missed.length) {
        result.textContent = initial ? `All ${total} correct on the first try. Learned.` : `Learned. You have now answered all ${total} correctly.`;
        form.append(button(another ? 'Try another set' : 'Start again', 'big', () => {
          const next = quiz(another ? another() : questions, onScore, another, report);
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
const KINDS = { book: "From the book's own questions", fill: 'Built from the chapter', ai: 'Written by AI' };

/** One question at a time for the person who decides what counts.
 *  items: questions with {key, problem?, passage?, reported?}. decide(item, status, question) saves it. */
export function review(items, decide, done) {
  const box = el('div', { className: 'review' });
  let n = 0, approved = 0, removed = 0;
  const next = () => { n++; show(); };
  const show = () => {
    const item = items[n];
    if (!item) return box.replaceChildren(el('p', { className: 'result', role: 'status', textContent: `Checked. ${approved} approved, ${removed} removed.` }), button('Close', 'primary big', done));
    const note = el('p', { className: 'note wrong', role: 'status' });
    const act = async (status, question) => {
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try { await decide(item, status, question); }
      catch (e) { note.textContent = e.message; box.querySelectorAll('button').forEach(b => { b.disabled = false; }); return; }
      if (status === 'approved') approved++; else removed++;
      next();
    };
    const passage = item.quote || item.passage;
    box.replaceChildren(
      el('p', { className: 'note', textContent: `Question ${n + 1} of ${items.length}. ${KINDS[item.from]}${item.test ? `, ${item.test}` : ''}.${item.reported ? ' Someone reported it.' : ''}` }),
      el('p', {}, el('strong', { textContent: item.question })),
      el('ul', {}, ...item.options.map((o, i) => el('li', { className: i === item.answer ? 'right' : '', textContent: i === item.answer ? `${o} (marked correct)` : o }))),
      ...(item.why ? [el('p', { textContent: item.why })] : []),
      el('p', { className: 'note', textContent: !passage ? 'No matching passage was found in the chapter.' : item.quote ? 'The chapter says:' : 'Closest passage in this chapter:' }),
      ...(passage ? [el('blockquote', { textContent: passage })] : []),
      ...(item.problem ? [el('p', { className: 'wrong', textContent: item.problem })] : []),
      note,
      el('div', { className: 'actions' }, button('Approve', 'primary', () => act('approved', item)), button('Fix', '', () => fix(item, act, note)),
        button('Remove', 'danger', () => act('removed')), button('Skip', '', next)),
      button('Stop checking', 'link', done));
  };
  const fix = (item, act, note) => {
    const area = (label, value, rows) => { const t = el('textarea', { rows, value }); return { t, row: el('label', {}, label, t) }; };
    const question = area('Question', item.question, 3), why = area('Why the answer is correct', item.why || '', 3);
    const options = item.options.map((o, i) => {
      const t = el('textarea', { rows: 2, value: o }), pick = el('input', { type: 'radio', name: 'fixanswer', checked: i === item.answer });
      return { t, pick, row: el('div', {}, el('label', {}, `Answer ${i + 1}`, t), el('label', { className: 'tick' }, pick, el('span', { textContent: `Answer ${i + 1} is correct` }))) };
    });
    box.querySelector('.actions').replaceWith(el('div', {}, question.row, ...options.map(o => o.row), why.row,
      el('div', { className: 'actions' }, button('Save and approve', 'primary', () => act('approved', { ...item, question: question.t.value, options: options.map(o => o.t.value),
        answer: options.findIndex(o => o.pick.checked), why: why.t.value })), button('Cancel', '', show))));
  };
  show();
  return box;
}

/** The ways to be quizzed on one module. bank: {book, fill, ai, reviews, tests, passage(q)}, or null while the book is being read.
 *  Only approved questions are scored. actions: {score, report?, decide?, redraw?}. */
function quizzes(scores, bank, actions) {
  if (!bank) return [el('p', { className: 'note', textContent: 'Reading the book for its questions…' })];
  const all = [...bank.ai || [], ...bank.book || [], ...bank.fill || []], out = [];
  const { approved, waiting, flagged } = sort(all, bank.reviews);
  // AI questions that cannot be found in the book are left for the checker, and are not practiced
  const practice = waiting.filter(q => !q.problem);
  if (bank.failed) out.push(el('p', { className: 'note', textContent: "The book's own questions need a connection, or the book downloaded. Open it again to retry." }));
  const piles = list => Object.fromEntries(['ai', 'book', 'fill'].map(k => [k, list.filter(q => q.from === k)]));
  const scored = (key, label, questions, another) => {
    const saved = el('p', { className: 'note', textContent: scoreText(scores[key]) });
    const start = button(label, 'primary', () => start.replaceWith(quiz(questions(), (n, of, learned) => { saved.textContent = scoreText(actions.score(key, n, of, learned)); }, another, actions.report)));
    return [saved, start];
  };
  const unscored = (label, questions, another) => {
    const start = button(label, '', () => start.replaceWith(quiz(questions(), () => {}, another, actions.report)));
    return start;
  };
  if (all.length) {
    out.push(el('p', { className: 'note', textContent: `${count(approved.length, 'question')} checked and counting toward your score. ${waiting.length} waiting to be checked${flagged.length ? `, ${flagged.length} reported` : ''}.` }));
    const size = list => Math.min(20, list.length);
    if (approved.length) out.push(...scored(bank.key, `Take the quiz (${count(size(approved), 'question')})`, () => mixed(piles(approved)), approved.length > 20 ? () => mixed(piles(approved)) : null));
    else out.push(el('p', { className: 'note', textContent: 'Nothing is scored until questions are checked.' }));
    if (practice.length) out.push(unscored(`Practice unchecked questions (${size(practice)}, not scored)`, () => mixed(piles(practice)), practice.length > 20 ? () => mixed(piles(practice)) : null));
    const todo = [...flagged.map(q => ({ ...q, reported: true })), ...waiting];
    if (actions.decide && todo.length) {
      const open = button(`Check questions (${todo.length})`, 'link', () => open.replaceWith(review(todo.map(q => ({ ...q, passage: q.quote ? '' : bank.passage(q) })), actions.decide, actions.redraw)));
      out.push(open);
    }
  }
  if (bank.tests?.length) out.push(el('h4', { textContent: "The book's practice tests" }), ...bank.tests.flatMap(t => {
    const s = sort(t.questions, bank.reviews), open = s.waiting.length + s.flagged.length, kept = s.approved.length + open;
    if (!kept) return [];
    return open ? [unscored(`${t.name} (${count(kept, 'question')}, not scored: ${s.approved.length} checked)`, () => [...s.approved, ...s.waiting])]
      : scored(t.key, `${t.name} (${count(kept, 'question')})`, () => s.approved);
  }));
  return out;
}

/** actions: {create(), replace(), score(key, first, total, learned), report(q), decide(item, status, question), redraw()};
 *  all but score are omitted when not possible. */
export function lesson(data, scores, bank, actions) {
  const questions = quizzes(scores, bank, actions);
  if (!data) {
    // A chapter that is itself the practice tests needs no lesson
    if (bank?.tests?.length) return questions;
    if (!actions.create) return [el('p', { className: 'note', textContent: 'No lesson for this module yet. Reconnect to create one.' }), ...questions];
    return [el('p', { className: 'note', textContent: 'Cloudflare AI writes a short lesson and situation questions from this chapter, then checks each answer against it. Everyone shares it.' }), button('Create lesson', 'primary', actions.create), ...questions];
  }
  const untested = data.questions.every(q => q.quote) ? data.points.filter((_, i) => !data.questions.some(q => q.point === i)) : [];
  return [
    ...data.summary.split(/\n+/).map(textContent => el('p', { textContent })),
    el('h4', { textContent: 'Key points' }), el('ul', {}, ...data.points.map(textContent => el('li', { textContent }))),
    ...(untested.length ? [el('p', { className: 'note', textContent: `Study these yourself, as no AI question passed the checks for them: ${untested.join('; ')}` })] : []),
    el('p', { className: 'note', textContent: 'Lesson and AI questions written by AI. An AI question counts only if it is found in the chapter and a person approves it.' }),
    ...questions, ...(actions.replace ? [button('Write a new lesson', 'link', actions.replace)] : []),
  ];
}
