// Books downloaded to this device, kept separately for each signed-in person.
import * as store from './store.js';
const base = (user, id) => `${user}|${id}|`;
export const book = (user, id) => store.get('offline', base(user, id) + 'meta');
export const chapter = (user, id, i) => store.get('offline', `${base(user, id)}ch|${i}`);
export const audio = (user, id, i) => store.get('offline', `${base(user, id)}au|${i}`);
export const pdf = (user, id) => store.get('offline', `${base(user, id)}pdf`);
export const art = (user, id, i) => store.get('offline', `${base(user, id)}art|${i}`);
export const dropArt = (user, id, i) => store.drop('offline', `${base(user, id)}art|${i}`);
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
/** True when the saved copy was made before the chapters were rebuilt. */
export const outdated = (copy, latest) => !!copy && (copy.revision || 0) !== (latest.revision || 0);
/** fetchers: {book(), chapter(i), audio(i), art(i), pdf()}. The book is listed only once everything is saved. */
export async function save(user, id, fetchers, onProgress) {
  const meta = await fetchers.book();
  if (outdated(await book(user, id), meta)) await remove(user, id);
  // Stories show artwork; other books show the PDF's pages
  if (meta.kind !== 'story' && !await pdf(user, id)) {
    try { await store.put('offline', `${base(user, id)}pdf`, await fetchers.pdf()); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  for (const [n, c] of meta.chapters.entries()) {
    const at = base(user, id);
    await store.put('offline', `${at}ch|${c.idx}`, await fetchers.chapter(c.idx));
    if (!c.audio) await dropAudio(user, id, c.idx);
    else if (!await audio(user, id, c.idx)) await store.put('offline', `${at}au|${c.idx}`, await fetchers.audio(c.idx));
    if (meta.art?.includes(c.idx)) await store.put('offline', `${at}art|${c.idx}`, await fetchers.art(c.idx));
    else await dropArt(user, id, c.idx);
    onProgress((n + 1) / meta.chapters.length);
  }
  await store.put('offline', base(user, id) + 'meta', meta);
  try { await navigator.storage?.persist?.(); } catch {}
}
