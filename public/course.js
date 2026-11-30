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
  const order = shuffled(q.options.map((_, i) => i), random);
  return { ...q, options: order.map(i => q.options[i]), answer: order.indexOf(q.answer) };
}

/** Takes turns between the lessons, so every module is in the course test. */
export function testQuestions(lessons, random = Math.random) {
  const piles = lessons.map(l => shuffled(l, random)), want = Math.min(40, Math.max(20, piles.length * 2)), out = [];
  for (let i = 0; out.length < want && piles.some(p => p[i]); i++) for (const p of piles) if (p[i] && out.length < want) out.push(p[i]);
  return shuffled(out, random);
}

/** Missed questions come back until each has been answered correctly.
 *  onScore(firstTry, total, learned) is called after the first try and again once everything is learned. */
export function quiz(questions, onScore) {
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
        set.append(el('p', { className: right ? 'right' : 'wrong', textContent: `${right ? 'Correct.' : `Not quite. The answer is: ${q.options[q.answer]}.`} ${q.why}` }),
          ...(q.quote ? [el('blockquote', { textContent: q.quote })] : []));
      });
      check.hidden = true;
      const initial = first === undefined;
      if (initial) first = asked.length - missed.length;
      if (!missed.length) {
        result.textContent = initial ? `All ${total} correct on the first try. Learned.` : `Learned. You have now answered all ${total} correctly.`;
        form.append(button('Start again', 'big', () => form.replaceWith(quiz(questions, onScore))));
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

/** actions: {create(), replace(), score(first, total, learned)}; create and replace are omitted when not possible. */
export function lesson(data, score, actions) {
  if (!data) {
    if (!actions.create) return [el('p', { className: 'note', textContent: 'No lesson for this module yet. Reconnect to create one.' })];
    return [el('p', { className: 'note', textContent: 'Cloudflare AI writes a short lesson and a quiz from this chapter, then checks each answer against it. Everyone shares it.' }), button('Create lesson and quiz', 'primary', actions.create)];
  }
  const saved = el('p', { className: 'note', textContent: scoreText(score) });
  const start = button(`Take the quiz (${data.questions.length} questions)`, 'primary', () => start.replaceWith(quiz(data.questions, (n, total, learned) => { saved.textContent = scoreText(actions.score(n, total, learned)); })));
  const checked = data.questions.every(q => q.quote);
  const untested = checked ? data.points.filter((_, i) => !data.questions.some(q => q.point === i)) : [];
  return [
    ...data.summary.split(/\n+/).map(textContent => el('p', { textContent })),
    el('h4', { textContent: 'Key points' }), el('ul', {}, ...data.points.map(textContent => el('li', { textContent }))),
    ...(untested.length ? [el('p', { className: 'note', textContent: `Study these yourself, as no question passed the checks for them: ${untested.join('; ')}` })] : []),
    el('p', { className: 'note', textContent: checked ? 'Written by AI. Each answer was checked a second time and shows its sentence from the chapter.' : 'Written by AI before answers were checked against the chapter. Write a new lesson for a checked, harder quiz.' }),
    saved, start, ...(actions.replace ? [button('Write a new lesson', 'link', actions.replace)] : []),
  ];
}
