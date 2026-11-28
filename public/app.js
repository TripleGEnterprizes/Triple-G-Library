import { readPdf } from './pdf.js';
import { cleanPages, detectChapters, chapterText } from './chapters.js';

const $ = s => document.querySelector(s);
const say = t => { $('#msg').textContent = t; };
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
let clerk, books = [], tab = 'mine';

async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = { authorization: `Bearer ${await clerk.session.getToken()}` };
  if (body) headers['content-type'] = 'application/json';
  if (raw) headers['content-type'] = 'application/pdf';
  const r = await fetch('/api/' + path, { method, headers, body: raw || (body && JSON.stringify(body)) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: r.status });
  return data;
}
const run = fn => (...a) => Promise.resolve(fn(...a)).catch(e => say(e.message));

function show(id) { for (const s of ['list', 'add', 'reader']) $('#' + s).hidden = s !== id; }
async function open(name) {
  await flush();
  tab = name; say('');
  document.querySelectorAll('nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.tab === name));
  if (name === 'add') return show('add');
  show('list'); books = []; draw();
  books = (await api('books?scope=' + name)).books; draw();
}

function draw() {
  const q = $('#search').value.toLowerCase(), k = $('#kind').value;
  const rows = books.filter(b => (!k || b.kind === k) && `${b.title} ${b.author || ''}`.toLowerCase().includes(q));
  $('#books').replaceChildren(...rows.map(b => {
    const status = b.chapter_idx != null ? `On chapter ${b.chapter_idx + 1} of ${b.chapter_count}` : b.chapter_count ? `${b.chapter_count} chapters` : 'Upload not finished: add the same PDF again';
    const li = el('li', { className: 'book' }, el('div', {}, el('strong', { textContent: b.title }), el('small', { textContent: [b.author, b.kind, status].filter(Boolean).join(' · ') })));
    if (b.chapter_count) li.append(el('button', { textContent: b.chapter_idx != null ? 'Continue' : 'Read', onclick: run(() => read(b.id)) }));
    if (!b.owned) li.append(el('button', { textContent: b.saved ? 'Remove' : 'Save', onclick: run(async () => { await api(`books/${b.id}/shelf`, { method: b.saved ? 'DELETE' : 'PUT' }); await open(tab); }) }));
    if (b.canDelete) li.append(el('button', { textContent: 'Delete', onclick: run(async () => { if (confirm(`Delete "${b.title}" for everyone?`)) { await api('books/' + b.id, { method: 'DELETE' }); await open(tab); } }) }));
    return li;
  }));
  if (!rows.length) $('#books').append(el('li', { textContent: 'Nothing here yet.' }));
}

// ---- Import ----
let imported;
function chapterRow(c) {
  const li = el('li', {},
    el('input', { type: 'text', value: c.title, ariaLabel: 'Chapter title', required: true }),
    el('input', { type: 'number', value: c.start + 1, min: 1, max: imported.pages.length, ariaLabel: 'Start page', required: true }));
  li.append(el('button', { type: 'button', textContent: '✕', ariaLabel: 'Remove chapter', onclick: () => li.remove() }));
  return li;
}
$('#file').onchange = run(async () => {
  const file = $('#file').files[0]; if (!file) return;
  $('#review').hidden = true; imported = null;
  if (file.size > 95 * 1024 * 1024) return say('PDF must be under 95 MB.');
  $('#bar').hidden = false; say('Reading the PDF…');
  const pdf = await readPdf(file, v => { $('#bar').value = v; });
  const pages = cleanPages(pdf.pages);
  if (pages.flat().join('').length < pages.length * 50) { $('#bar').hidden = true; return say('This looks like a scanned PDF. Text recognition is not supported yet.'); }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
  const { chapters, method } = detectChapters(pages, pdf.outline);
  imported = { file, pages, hash };
  $('#title').value = pdf.title || file.name.replace(/\.pdf$/i, ''); $('#author').value = pdf.author || '';
  $('#found').textContent = method === 'none' ? 'No chapters found automatically' : `${chapters.length} sections found (from ${method})`;
  $('#chapters').replaceChildren(...chapters.map(chapterRow));
  $('#review').hidden = false; $('#bar').hidden = true; say('');
});
$('#addch').onclick = () => $('#chapters').append(chapterRow({ title: 'New chapter', start: 0 }));
$('#review').onsubmit = async ev => {
  ev.preventDefault();
  const rows = [...$('#chapters').children].map(li => { const [t, p] = li.querySelectorAll('input'); return { title: t.value, start: p.valueAsNumber - 1 }; }).sort((a, b) => a.start - b.start);
  if (!rows.length || rows.some((r, i) => i && r.start === rows[i - 1].start)) return say('Each chapter needs its own start page.');
  rows[0].start = 0; // nothing before the first chapter gets dropped
  const list = rows.map((r, i) => ({ ...r, end: (rows[i + 1]?.start ?? imported.pages.length) - 1 }))
    .map(c => ({ ...c, text: chapterText(imported.pages, c) })).filter(c => c.text);
  const button = ev.submitter; button.disabled = true; $('#bar').hidden = false; $('#bar').value = 0;
  try {
    say('Uploading the PDF…');
    const { id } = await api('books', { method: 'POST', body: { title: $('#title').value, author: $('#author').value, kind: $('#type').value, fileHash: imported.hash } });
    await api(`books/${id}/pdf`, { method: 'PUT', raw: imported.file });
    for (const [i, c] of list.entries()) {
      say(`Saving chapter ${i + 1} of ${list.length}…`);
      await api(`books/${id}/chapters/${i}`, { method: 'PUT', body: { title: c.title, text: c.text, startPage: c.start + 1, endPage: c.end + 1 } });
      $('#bar').value = (i + 1) / list.length;
    }
    await api(`books/${id}/finish`, { method: 'POST', body: { count: list.length } });
    $('#review').hidden = true; $('#file').value = ''; await open('mine'); say('Book saved.');
  } catch (e) { say(e.message + ' Press save to try again.'); }
  finally { button.disabled = false; $('#bar').hidden = true; }
};

// ---- Reader and progress ----
let current, timer, ready = false;
const key = () => `progress:${clerk.user.id}`;
const queue = () => { try { return JSON.parse(localStorage.getItem(key())) || {}; } catch { return {}; } };
const store = q => { try { localStorage.setItem(key(), JSON.stringify(q)); } catch {} };
async function flush() {
  for (const [id, p] of Object.entries(queue())) {
    try { await api(`books/${id}/progress`, { method: 'PUT', body: p }); }
    catch (e) { if (e.status !== 400 && e.status !== 404) continue; }
    const q = queue(); if (q[id]?.at === p.at) { delete q[id]; store(q); }
  }
}
function remember() {
  if (!current || !ready || $('#reader').hidden) return;
  const max = document.documentElement.scrollHeight - innerHeight;
  const q = queue();
  q[current.id] = { chapter: Number($('#chapter').value), position: max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0, at: Date.now() };
  store(q); clearTimeout(timer); timer = setTimeout(flush, 1500);
}
async function loadChapter(i, position = 0) {
  ready = false; $('#chapter').value = i; $('#text').textContent = 'Loading…';
  const { text } = await api(`books/${current.id}/chapters/${i}`);
  if (Number($('#chapter').value) !== i) return;
  $('#text').textContent = text; $('#next').hidden = i >= current.chapters.length - 1;
  scrollTo(0, position * (document.documentElement.scrollHeight - innerHeight)); ready = true; remember();
}
async function read(id) {
  await flush(); say('');
  current = await api('books/' + id);
  $('#booktitle').textContent = current.title;
  $('#chapter').replaceChildren(...current.chapters.map(c => new Option(c.title, c.idx)));
  show('reader');
  const local = queue()[id], saved = current.progress;
  const p = local && (!saved || local.at > saved.updated_at) ? local : saved && { chapter: saved.chapter_idx, position: saved.position };
  await loadChapter(p?.chapter ?? 0, p?.position ?? 0);
}
$('#chapter').onchange = run(() => loadChapter(Number($('#chapter').value)));
$('#next').onclick = run(() => loadChapter(Number($('#chapter').value) + 1));
$('#back').onclick = run(() => { remember(); ready = false; return open(tab); });
addEventListener('scroll', remember, { passive: true });
addEventListener('online', flush);
$('#search').oninput = draw; $('#kind').onchange = draw;
document.querySelectorAll('nav button').forEach(b => { b.onclick = run(() => { ready = false; return open(b.dataset.tab); }); });

// ---- Sign in ----
function script(src, key) {
  return new Promise((ok, fail) => { const s = el('script', { src, async: true, crossOrigin: 'anonymous', onload: ok, onerror: () => fail(new Error('Could not load sign-in')) }); if (key) s.dataset.clerkPublishableKey = key; document.head.append(s); });
}
run(async () => {
  const { clerkKey } = await (await fetch('/api/config')).json();
  if (!clerkKey) return say('Sign-in is not set up yet: add the Clerk publishable key.');
  const host = atob(clerkKey.split('_')[2]).replace(/\$$/, '');
  await script(`https://${host}/npm/@clerk/ui@1/dist/ui.browser.js`);
  await script(`https://${host}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, clerkKey);
  clerk = window.Clerk; await clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
  say('');
  if (!clerk.isSignedIn) return clerk.mountSignIn($('#signin'));
  clerk.mountUserButton($('#user')); $('#app').hidden = false;
  clerk.addListener(({ session }) => { if (session === null) location.reload(); });
  await open('mine');
})();
