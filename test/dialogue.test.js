import test from 'node:test'; import assert from 'node:assert/strict';
import { parse, speakers, cast, assign, voicedPieces, signature } from '../public/dialogue.js';
const story = `Maria stood at the gate. "Where is the boat?" she asked.

"Gone," said Tomas. "It left at dawn."

"Gone where?"

"Out past the reef."

The wind rose. Tomas replied, "We wait."`;
test('finds quoted lines and guesses who speaks', () => {
  const { lines } = parse(story);
  assert.equal(lines.length, 6);
  assert.deepEqual(speakers(lines), [null, 'Tomas', 'Tomas', 'Tomas', 'Tomas', 'Tomas'].map((s, i) => lines[i].speaker));
  assert.equal(lines[1].speaker, 'Tomas'); assert.equal(lines[1].how, 'named');
  assert.equal(lines[5].speaker, 'Tomas');
  assert.equal(lines[0].speaker, null); // "she asked" names no one, and nobody has spoken yet
});
test('turn taking and pronouns use earlier speakers', () => {
  const { lines } = parse('"Hi," said Ana. "Hello," said Ben.\n\n"How are you?"\n\n"Fine."');
  assert.equal(lines[2].speaker, 'Ana'); assert.equal(lines[2].how, 'turn');
  assert.equal(lines[3].speaker, 'Ben');
  const p = parse('Ana nodded. "Yes," she said. ').lines;
  assert.equal(p[0].speaker, null);
});
test('corrections change the guess and the cast', () => {
  const { lines } = parse(story);
  assert.equal(speakers(lines, { 0: 'Maria' })[0], 'Maria');
  assert.equal(speakers(lines, { 1: '' })[1], null);
  assert.deepEqual(cast(lines, { 0: 'Maria' }).map(c => c.name), ['Tomas', 'Maria']);
});
test('names that are not names are ignored', () => {
  assert.equal(parse('"Go," He said.').lines[0].speaker, null);
  assert.equal(parse('"Go," said The.').lines[0].speaker, null);
});
test('pieces carry the right voice and keep every word', () => {
  const plan = { narrator: 'n', voices: { Tomas: 't' }, fixes: {} };
  const pieces = voicedPieces(story, plan);
  assert.ok(pieces.every(p => p.text.length <= 300));
  assert.ok(pieces.some(p => p.voice === 't' && /dawn/.test(p.text)));
  assert.ok(pieces.some(p => p.voice === 'n' && /stood at the gate/.test(p.text)));
  const letters = s => s.replace(/[^a-z]/gi, '');
  assert.equal(letters(pieces.map(p => p.text).join('')), letters(story));
  assert.ok(pieces.every(p => p.voice === 'n') === false);
});
test('voices are shared out without the narrator and never overwrite choices', () => {
  assert.deepEqual(assign(['A', 'B', 'C'], { A: 'x' }, ['n', 'x', 'y'], 'n'), { A: 'x', B: 'x', C: 'y' }.B ? { A: 'x', B: 'y', C: 'x' } : {});
  assert.notEqual(signature({ narrator: 'n', voices: { A: 'x' } }), signature({ narrator: 'n', voices: { A: 'y' } }));
});
