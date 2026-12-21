// Books downloaded to this device, kept separately for each signed-in person.
import * as store from './store.js';
const base = (user, id) => `${user}|${id}|`;
export const book = (user, id) => store.get('offline', base(user, id) + 'meta');
export const chapter = (user, id, i) => store.get('offline', `${base(user, id)}ch|${i}`);
export const audio = (user, id, i) => store.get('offline', `${base(user, id)}au|${i}`);
export const pdf = (user, id) => store.get('offline', `${base(user, id)}pdf`);
export const art = (user, id, i) => store.get('offline', `${base(user, id)}art|${i}`);
export const dropArt = (user, id, i) => store.drop('offline', `${base(user, id)}art|${i}`);
/** The slideshow of a chapter: where each scene begins, and its pictures. */
export const sceneList = (user, id, i) => store.get('offline', `${base(user, id)}sl|${i}`);
export const scene = (user, id, i, n) => store.get('offline', `${base(user, id)}sc|${i}|${n}`);
export const dropScenes = async (user, id, i) => { for (const k of await store.list('offline', `${base(user, id)}sc|${i}|`)) await store.drop('offline', k); await store.drop('offline', `${base(user, id)}sl|${i}`); };
export const remove = (user, id) => store.drop('offline', base(user, id));
export const clearAll = () => store.clear('offline');
export const dropAudio = (user, id, i) => store.drop('offline', `${base(user, id)}au|${i}`);
/** Keeps the saved copy's notes, finished modules and place up to date. */
export async function keepState(user, id, state) {
  const meta = await book(user, id);
  if (meta) await store.put('offline', base(user, id) + 'meta', { ...meta, ...state });
}
/** What this device holds for a book. latest ({revision, audio, art, flows} counts) adds what has changed since. */
export async function check(user, id, latest) {
  const meta = await book(user, id);
  if (!meta) return null;
  const keys = new Set((await store.list('offline', base(user, id))).map(k => k.slice(base(user, id).length)));
  const count = (list, prefix) => list.filter(i => keys.has(prefix + i)).length;
  const all = meta.chapters.map(c => c.idx), heard = meta.chapters.filter(c => c.audio).map(c => c.idx), drawn = meta.art || [];
  const text = count(all, 'ch|'), audio = count(heard, 'au|'), need = [];
  if (latest && outdated(meta, latest)) need.push('the rebuilt chapters');
  if (text < all.length) need.push('chapter text');
  if (audio < heard.length || latest?.audio > heard.length) need.push('new audio');
  if (count(drawn, 'art|') < drawn.length || latest?.art > drawn.length) need.push('new artwork');
  const pictures = Object.values(meta.scenes || {}).reduce((sum, c) => sum + c.ready, 0);
  if ([...keys].filter(k => k.startsWith('sc|')).length < pictures || latest?.scenes > pictures) need.push('new pictures');
  if (latest?.flows > Object.keys(meta.flows || {}).length) need.push('new flowcharts');
  if (!keys.has('pdf')) need.push('the book pages');
  return { need, chapters: text, audio, pages: !!await pdf(user, id) };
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
  // The PDF, for reading the book pages
  if (!await pdf(user, id)) {
    let file = false; // false: the server has no PDF, so there is nothing more to fetch
    try { file = await fetchers.pdf(); }
    catch (e) { if (e.status !== 404) throw e; }
    await store.put('offline', `${base(user, id)}pdf`, file);
  }
  for (const [n, c] of meta.chapters.entries()) {
    const at = base(user, id);
    await store.put('offline', `${at}ch|${c.idx}`, await fetchers.chapter(c.idx));
    if (!c.audio) await dropAudio(user, id, c.idx);
    else if (!await audio(user, id, c.idx)) await store.put('offline', `${at}au|${c.idx}`, await fetchers.audio(c.idx));
    if (meta.art?.includes(c.idx)) await store.put('offline', `${at}art|${c.idx}`, await fetchers.art(c.idx));
    else await dropArt(user, id, c.idx);
    const shown = meta.scenes?.[c.idx];
    if (shown?.ready && fetchers.sceneList) {
      const list = await fetchers.sceneList(c.idx);
      await store.put('offline', `${at}sl|${c.idx}`, list);
      for (const s of list.scenes) if (s.ready && !await scene(user, id, c.idx, s.n)) await store.put('offline', `${at}sc|${c.idx}|${s.n}`, await fetchers.scene(c.idx, s.n));
    } else await dropScenes(user, id, c.idx);
    onProgress((n + 1) / meta.chapters.length);
  }
  await store.put('offline', base(user, id) + 'meta', meta);
  try { await navigator.storage?.persist?.(); } catch {}
}
