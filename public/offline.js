// Books downloaded to this device, kept separately for each signed-in person.
import * as store from './store.js';
const base = (user, id) => `${user}|${id}|`;
export const book = (user, id) => store.get('offline', base(user, id) + 'meta');
export const chapter = (user, id, i) => store.get('offline', `${base(user, id)}ch|${i}`);
export const audio = (user, id, i) => store.get('offline', `${base(user, id)}au|${i}`);
export const remove = (user, id) => store.drop('offline', base(user, id));
export const clearAll = () => store.clear('offline');
export const dropAudio = (user, id, i) => store.drop('offline', `${base(user, id)}au|${i}`);
/** Keeps the saved copy's notes, finished modules and place up to date. */
export async function keepState(user, id, state) {
  const meta = await book(user, id);
  if (meta) await store.put('offline', base(user, id) + 'meta', { ...meta, ...state });
}
export async function books(user) {
  const keys = (await store.list('offline', user + '|')).filter(k => k.endsWith('|meta'));
  return Promise.all(keys.map(k => store.get('offline', k)));
}
/** fetchers: {book(), chapter(i), audio(i)}. The book is listed only once everything is saved. */
export async function save(user, id, fetchers, onProgress) {
  const meta = await fetchers.book();
  for (const [n, c] of meta.chapters.entries()) {
    const at = base(user, id);
    await store.put('offline', `${at}ch|${c.idx}`, await fetchers.chapter(c.idx));
    if (!c.audio) await dropAudio(user, id, c.idx);
    else if (!await audio(user, id, c.idx)) await store.put('offline', `${at}au|${c.idx}`, await fetchers.audio(c.idx));
    onProgress((n + 1) / meta.chapters.length);
  }
  await store.put('offline', base(user, id) + 'meta', meta);
  try { await navigator.storage?.persist?.(); } catch {}
}
