// Notices when the voice has gone silent, and decides what to try next.
const TICK = 5000, SLEPT = 90_000;

/** How long silence is normal, in milliseconds. rate: seconds per letter measured so far in this job. */
export function limit({ speaking, fast, letters = 0, rate = 0 }) {
  if (!speaking) return 300_000; // loading the voice can be quiet for minutes
  const usual = fast ? 180_000 : 600_000;
  return rate ? Math.max(usual, rate * letters * 5000) : usual;
}

/** Calls onStall after that much silence. Time the computer spent asleep does not count. */
export function watch(allowed, onStall, clock = () => Date.now()) {
  let quiet = 0, last = clock();
  const timer = setInterval(() => {
    const now = clock(), gap = now - last;
    last = now;
    quiet = gap > SLEPT ? 0 : quiet + gap;
    if (quiet >= allowed) { clearInterval(timer); onStall(); }
  }, TICK);
  return {
    heard(next = allowed) { allowed = next; quiet = 0; last = clock(); },
    stop() { clearInterval(timer); },
  };
}

/** After a failure: {fast, wait} for another try, or null to give up. failed counts what has gone wrong. */
export function nextTry(error, fast, failed) {
  if (!error.stalled && /fetch|network/i.test(error.message)) return ++failed.network < 3 ? { fast, wait: failed.network * 2000 } : null;
  const times = ++failed.voice;
  if (times === 1) return { fast, wait: 1000 }; // a fresh start often clears it
  if (fast) { failed.voice = 0; return { fast: false, wait: 1000 }; }
  return null;
}

/** Whether the next chapter should try the graphics chip: yes, until it has failed on two chapters in a row.
 *  ran(tried, kept) is told how each chapter went. */
export function chip(wanted) {
  let missed = 0;
  return {
    use: () => wanted && missed < 2,
    /** One more failure now would turn it off */
    failedLast: () => missed === 1,
    ran(tried, kept) { if (tried) missed = kept ? 0 : missed + 1; return missed; },
  };
}
