// Finds words the AI says it copied, so only text really in the chapter is ever shown as a source.
/** Letters and digits only, with each one's place in the original text. */
function plain(value) {
  let out = '';
  const at = [];
  for (const m of value.matchAll(/[\p{L}\p{N}]/gu)) {
    for (const c of m[0].toLowerCase()) { out += c; at.push(m.index); }
  }
  return { out, at };
}

/** Where a quoted passage sits in the chapter, ignoring spacing and punctuation. Returns null if it is not there. */
export function locate(chapter, quote, indexed = plain(chapter)) {
  const key = plain(quote).out;
  if (key.length < 20) return null;
  const i = indexed.out.indexOf(key);
  if (i < 0) return null;
  let end = indexed.at[i + key.length - 1] + 1;
  if (/[.!?]/.test(chapter[end] || '')) end++;
  return { start: indexed.at[i], end };
}
export { plain };
