// Changes made while reading (progress, notes, completed modules) wait here until the server has them.
let user = '';
const key = () => `outbox:${user}`;
export const setUser = id => { user = id; };
export const pending = () => { try { return JSON.parse(localStorage.getItem(key())) || {}; } catch { return {}; } };
const write = q => { try { localStorage.setItem(key(), JSON.stringify(q)); } catch {} };
/** One waiting change per path: a newer one replaces the older. */
export function add(path, method, body) { const q = pending(); q[path] = { method, body, at: Date.now() }; write(q); }
let busy;
export function flush(send) {
  return busy ||= (async () => {
    for (const [path, op] of Object.entries(pending())) {
      try { await send(path, op); }
      catch (e) { if (![400, 403, 404].includes(e.status)) continue; } // keep it and retry later
      const q = pending(); if (q[path]?.at === op.at) { delete q[path]; write(q); }
    }
  })().finally(() => { busy = null; });
}
