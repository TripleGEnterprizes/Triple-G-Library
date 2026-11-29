import test from 'node:test'; import assert from 'node:assert/strict';
import { detectChapters } from '../public/chapters.js';
// A Contents as text recognition actually returned it: four pages, no page numbers,
// spaced-out letters, one chapter banner lost, and a last page with no banner at all.
const contents = [
  ['Table of Contents', 'INTRODUCTION TO REMOTE PILOTING', 'Historical Development and Evolution of Drones', 'Importance of FAA Part 107 Certification', 'CHAPTER 1', 'UN DERSTANDING FAA REGULATIONS', 'Airspace Restrictions and Classifications', 'CHAPTER 2', 'OPERATING REQUIREMENTS', 'Night Operations'],
  ['Operations in Adverse Weather Conditions', 'CHAPTER 3', '- AIRCRAFT OPERATIONS AND PERFORMANCE', 'Pre-Flight Preparations', 'Flight Control 1 s and Maneuvering', 'CHAPTER 4', 'WEATHER AND ATMOSPHERIC CONDITIONS', '~ Interpreting Weather Reports'],
  ['Collaborative Learning', 'Official E FAA Materials fi', '‘CH A PT E R ; 7', 'PRACTICE EXAMS', 'Practice Te 3', 'Practice Test 2', 'Practice Test 4', 'Practice Test 5', 'KEY CONCEPTS', 'Drone Technology and] Equipment', 'Remote Pilot Responsibilities'],
  ['CONCLUSION AND NEXT STEPS', '~ Strategies for Ongoing Education Post-Examination', 'Application of Knowledge in Practical Contexts', 'Advancing Career and Professional Skills i', 'Future O Of or uw i ies in UAS Oper ations'],
];
const prose = ['The narrative of drone technology moves on from page to page, in long lines.', 'It ends here.'];
const open = (...head) => [...head, ...prose];
test('chapters from a scanned Contents without page numbers', () => {
  const pages = [['REMOTE PILOT TEST PREP'], ...contents,
    open('Introduction to Remote Piloting', 'Historical Development and Evolution of Drones'),
    open('Chapter 1', 'Understanding FAA Regulations'), prose,
    open('Chapter 2', 'Operating Requirements'),
    open('Chapter 3', 'Aircraft Operations and Performance'),
    open('Chapter 4', 'Weather and Atmospheric Conditions'),
    open('Chapter 7', 'Practice Exams'), open('Practice Test 2'),
    open('Chapter 8', 'Key Concepts'),
    open('Conclusion and Next Steps')];
  assert.deepEqual(detectChapters(pages).chapters.map(c => [c.title, c.start]), [
    ['Front matter', 0], ['Introduction to Remote Piloting', 5], ['Chapter 1: Understanding FAA Regulations', 6],
    ['Chapter 2: Operating Requirements', 8], ['Chapter 3: Aircraft Operations and Performance', 9],
    ['Chapter 4: Weather and Atmospheric Conditions', 10], ['Chapter 7: Practice Exams', 11],
    ['Chapter 8: Key Concepts', 13], ['Conclusion and Next Steps', 14]]);
});
test('a divider page straight after the Contents is not taken as more Contents', () => {
  const pages = [contents[0], ['Introduction to Remote Piloting', 'Historical Development and Evolution of Drones', 'Importance of FAA Part 107 Certification', 'A New Line'],
    open('Chapter 1', 'Understanding FAA Regulations'), open('Chapter 2', 'Operating Requirements')];
  assert.deepEqual(detectChapters(pages).chapters.map(c => c.start), [0, 1, 2, 3]);
});
