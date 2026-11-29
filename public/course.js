// Draws course lessons and quizzes. Quizzes are marked on the device, so they work offline.
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (textContent, className, onclick) => el('button', { type: 'button', className: 'btn ' + className, textContent, onclick });

export function shuffled(list, random = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const scoreText = s => s ? `Last score ${s.score} of ${s.total}. Best ${s.best}%.` : '';

/** onScore(score, total) is called each time the answers are checked. */
export function quiz(questions, onScore) {
  const result = el('p', { className: 'result', role: 'status' });
  const sets = questions.map((q, n) => el('fieldset', {}, el('legend', { textContent: `${n + 1}. ${q.question}` }),
    ...q.options.map((o, i) => el('label', { className: 'tick' }, el('input', { type: 'radio', name: 'q' + n, value: i, required: true }), el('span', { textContent: o })))));
  const check = el('button', { type: 'submit', className: 'btn primary big', textContent: 'Check answers' });
  const again = button('Try again', 'big', () => form.replaceWith(quiz(questions, onScore))); again.hidden = true;
  const form = el('form', { className: 'quiz' }, ...sets, result, check, again);
  form.onsubmit = e => {
    e.preventDefault();
    let score = 0;
    sets.forEach((set, n) => {
      const q = questions[n], inputs = [...set.querySelectorAll('input')], picked = inputs.findIndex(i => i.checked), right = picked === q.answer;
      if (right) score++;
      inputs.forEach(i => { i.disabled = true; });
      set.append(el('p', { className: right ? 'right' : 'wrong', textContent: `${right ? 'Correct.' : `Not quite. The answer is: ${q.options[q.answer]}.`} ${q.why}` }));
    });
    check.hidden = true; again.hidden = false;
    result.textContent = `You got ${score} of ${questions.length}.`;
    onScore(score, questions.length);
  };
  return form;
}

/** actions: {create(), replace(), score(n, total)}; create and replace are omitted when not possible. */
export function lesson(data, score, actions) {
  if (!data) {
    if (!actions.create) return [el('p', { className: 'note', textContent: 'No lesson for this module yet. Reconnect to create one.' })];
    return [el('p', { className: 'note', textContent: 'Cloudflare AI writes a short lesson and quiz from this chapter. Everyone shares it.' }), button('Create lesson and quiz', 'primary', actions.create)];
  }
  const saved = el('p', { className: 'note', textContent: scoreText(score) });
  const start = button('Take the quiz', 'primary', () => start.replaceWith(quiz(data.questions, (n, total) => { saved.textContent = scoreText(actions.score(n, total)); })));
  return [
    ...data.summary.split(/\n+/).map(textContent => el('p', { textContent })),
    el('h4', { textContent: 'Key points' }), el('ul', {}, ...data.points.map(textContent => el('li', { textContent }))),
    el('p', { className: 'note', textContent: 'Written by AI. Check anything important against the chapter.' }),
    saved, start, ...(actions.replace ? [button('Write a new lesson', 'link', actions.replace)] : []),
  ];
}
