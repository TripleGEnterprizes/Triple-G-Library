// How far through a book or course one reader is, 0 to 100.
export const teachable = chapters => chapters.filter(c => c.title !== 'Front matter');

/** Courses count finished modules. Books count the text before the reader's place. */
export function percent({ kind, chapters, done = [], progress }) {
  if (kind === 'course') {
    const modules = teachable(chapters);
    return modules.length ? Math.floor(modules.filter(c => done.includes(c.idx)).length / modules.length * 100) : 0;
  }
  const total = chapters.reduce((n, c) => n + (c.char_count || 0), 0);
  if (!progress || !total) return 0;
  const read = chapters.reduce((n, c) => n + (c.idx < progress.chapter_idx ? c.char_count : c.idx === progress.chapter_idx ? c.char_count * progress.position : 0), 0);
  // Rounded to a whole number; the last line of a book counts as finished
  return Math.min(100, read / total >= 0.995 ? 100 : Math.floor(read / total * 100));
}
