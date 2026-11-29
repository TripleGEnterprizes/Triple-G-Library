// Pure functions: waiting times in words. First guesses, used until this device has made some audio.
// "fast" matches whole chapters timed on a laptop, including the time to start the voice.
const SECONDS_PER_CHARACTER = { fast: 0.04, standard: 0.13 };
export const estimate = (characters, fast, measured) => characters * (measured || SECONDS_PER_CHARACTER[fast ? 'fast' : 'standard']);
export function wait(seconds) {
  if (seconds < 90) return 'about a minute';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `about ${minutes} minutes`;
  return `about ${Math.round(minutes / 30) / 2} hours`;
}
export function clock(seconds) {
  const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = n => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
