// Pure function: cut chapter text into short pieces the voice model can read well.
export function splitText(text, max = 300) {
  const sentences = text.replace(/[ \t]+/g, ' ').split(/\n{2,}|(?<=[.!?…]["”’')\]]?)\s+/)
    .map(s => s.replace(/\s+/g, ' ').trim()).filter(s => /[\p{L}\p{N}]/u.test(s));
  const short = [];
  for (let s of sentences) {
    while (s.length > max) { // break long sentences at punctuation, else at a space
      const head = s.slice(0, max);
      let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf('—')) + 1;
      if (cut < max / 3) cut = head.lastIndexOf(' ');
      if (cut < 1) cut = max;
      short.push(s.slice(0, cut).trim()); s = s.slice(cut).trim();
    }
    if (s) short.push(s);
  }
  return short.reduce((out, s) => {
    if (out.length && out.at(-1).length + s.length + 1 <= max) out[out.length - 1] += ' ' + s; else out.push(s);
    return out;
  }, []);
}
