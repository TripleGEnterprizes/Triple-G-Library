import test from 'node:test'; import assert from 'node:assert/strict';
import { locate, checkFlow } from '../src/flow.js';
const chapter = 'Before flying, check the weather report carefully.\nThen inspect the aircraft for any\ndamage before takeoff. Finally, record the flight in your logbook today.';

test('a quote is found despite line breaks, case and punctuation', () => {
  const place = locate(chapter, 'then INSPECT the aircraft for any damage before takeoff');
  assert.equal(chapter.slice(place.start, place.end), 'Then inspect the aircraft for any\ndamage before takeoff.');
  assert.equal(locate(chapter, 'Always file a flight plan with the tower first.'), null);
  assert.equal(locate(chapter, 'check the'), null); // too short to prove anything
});
test('steps without a real source are dropped', () => {
  const real = [['Check weather', 'Before flying, check the weather report carefully.'], ['Inspect', 'Then inspect the aircraft for any damage before takeoff.'], ['Record', 'Finally, record the flight in your logbook today.']]
    .map(([label, quote]) => ({ label, quote }));
  const made = { label: 'Invented', quote: 'File a flight plan with the nearest control tower.' };
  const flow = checkFlow({ found: true, title: 'Preflight', steps: [...real.slice(0, 2), made, real[2], real[0]] }, chapter);
  assert.deepEqual(flow.steps.map(s => s.label), ['Check weather', 'Inspect', 'Record']);
  assert.equal(flow.steps[1].quote, 'Then inspect the aircraft for any\ndamage before takeoff.');
  assert.equal(checkFlow({ found: true, title: 'x', steps: [real[0], real[1], made] }, chapter), null);
  assert.equal(checkFlow({ found: false, title: '', steps: real }, chapter), null);
  assert.equal(checkFlow('not json', chapter), null);
});
