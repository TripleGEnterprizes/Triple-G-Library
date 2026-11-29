import test from 'node:test'; import assert from 'node:assert/strict';
import { detectChapters } from '../public/chapters.js';
test('a Contents page without page numbers can run over two pages', () => {
  const body = ['Plain body text goes here.', 'More body text follows it.'];
  const pages = [
    ['Table of Contents', 'CHAPTER 1', 'REGULATIONS', 'Airspace', 'CHAPTER 2', 'OPERATING RULES', 'Navigation'],
    ['Adverse Weather', 'CHAPTER 3', '- AIRCRAFT PERFORMANCE', 'Pre-Flight Preparations', 'CHAPTER 4', 'WEATHER', 'Reports'],
    ['Introduction', ...body],
    ['Chapter 1', 'Regulations', ...body], ['Chapter 2', 'Operating Rules', ...body],
    ['Chapter 3', 'Aircraft Performance', ...body], ['Chapter 4', 'Weather', ...body],
  ];
  const { chapters } = detectChapters(pages);
  assert.deepEqual(chapters.map(c => [c.title, c.start]), [['Front matter', 0], ['Chapter 1: Regulations', 3], ['Chapter 2: Operating Rules', 4], ['Chapter 3: Aircraft Performance', 5], ['Chapter 4: Weather', 6]]);
});
