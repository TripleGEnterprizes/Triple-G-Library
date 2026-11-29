import test from 'node:test'; import assert from 'node:assert/strict';
import { splitText } from '../public/speech.js';
test('splits text into short pieces without losing words', () => {
  const text = 'A short one. Another short one!\n\n' + 'very long clause, '.repeat(60) + 'end. "Quoted?" Yes.\n***\n' + 'x'.repeat(700);
  const parts = splitText(text, 300);
  assert.ok(parts.every(p => p.length <= 300 && p.length > 0));
  const letters = s => s.replace(/[^a-z]/gi, '');
  assert.equal(letters(parts.join('')), letters(text));
  assert.equal(parts[0], 'A short one. Another short one!');
});
