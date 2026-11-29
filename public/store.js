// Small key/value storage on this device (IndexedDB). Stores: parts (audio in progress), offline (downloads).
let db;
const open = () => db ||= new Promise((ok, fail) => {
  const r = indexedDB.open('library', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('parts'); r.result.createObjectStore('offline'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => { db = null; fail(r.error); };
});
async function run(name, mode, fn) {
  const d = await open();
  return new Promise((ok, fail) => {
    const t = d.transaction(name, mode), r = fn(t.objectStore(name));
    t.oncomplete = () => ok(r?.result); t.onabort = t.onerror = () => fail(t.error);
  });
}
const range = prefix => IDBKeyRange.bound(prefix, prefix + '￿');
export const get = (s, k) => run(s, 'readonly', o => o.get(k));
export const put = (s, k, v) => run(s, 'readwrite', o => o.put(v, k));
export const list = (s, prefix) => run(s, 'readonly', o => o.getAllKeys(range(prefix)));
export const drop = (s, prefix) => run(s, 'readwrite', o => o.delete(range(prefix)));
export const clear = s => run(s, 'readwrite', o => o.clear());
