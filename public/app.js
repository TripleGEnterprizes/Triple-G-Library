import { readPdf } from './pdf.js';
import { cleanPages, detectChapters, chapterText } from './chapters.js';
import { recognise, forget } from './ocr.js';
import { readContents, locatePicked } from './contents.js';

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
  show('list'); books = []; $('#books').replaceChildren(el('li', { className: 'note', textContent: 'Loading books…' }));
  books = (await api('books?scope=' + name)).books; draw();
}

function draw() {
  const q = $('#search').value.toLowerCase(), k = $('#kind').value;
  const rows = books.filter(b => (!k || b.kind === k) && `${b.title} ${b.author || ''}`.toLowerCase().includes(q));
  $('#books').replaceChildren(...rows.map(bookCard));
  if (!rows.length) $('#books').append(emptyShelf(books.length));
}
function bookCard(b) {
  const reading = b.chapter_idx != null;
  const status = reading ? `Chapter ${b.chapter_idx + 1} of ${b.chapter_count}` : b.chapter_count ? `${b.chapter_count} chapters` : 'Upload not finished: add the same PDF again';
  const info = el('div', {}, el('h3', { textContent: b.title }),
    el('p', { className: 'note', textContent: [b.author, b.kind === 'course' ? 'Course' : ''].filter(Boolean).join(', ') }),
    el('p', { className: 'note', textContent: status }));
  if (reading) info.append(el('progress', { max: b.chapter_count, value: b.chapter_idx + 1, ariaLabel: 'Reading progress' }));
  const actions = el('div', { className: 'actions' });
  const action = (text, style, onclick) => actions.append(el('button', { className: `btn ${style}`, textContent: text, onclick: run(onclick) }));
  if (b.chapter_count) action(reading ? 'Continue' : 'Read', 'primary', () => read(b.id));
  if (!b.owned) action(b.saved ? 'Remove' : 'Save', '', async () => { await api(`books/${b.id}/shelf`, { method: b.saved ? 'DELETE' : 'PUT' }); await open(tab); });
  if (b.canDelete) action('Delete', 'link danger', async () => { if (confirm(`Delete "${b.title}" for everyone?`)) { await api('books/' + b.id, { method: 'DELETE' }); await open(tab); } });
  info.append(actions);
  // The same title always gets the same cover color
  const shade = [...b.title].reduce((n, c) => n + c.codePointAt(0), 0) % 5;
  return el('li', { className: 'card book' }, el('div', { className: `cover c${shade}`, textContent: b.title.replace(/^(the|an|a)\s+/i, '').match(/\p{L}|\p{N}/u)?.[0].toUpperCase() || '', ariaHidden: 'true' }), info);
}
function emptyShelf(total) {
  const li = el('li', { className: 'card empty' });
  if (total) li.append('No books match your search.');
  else li.append(el('p', { textContent: tab === 'mine' ? 'Your shelf is empty.' : 'No books have been added yet.' }),
    el('button', { className: 'btn primary', textContent: 'Add a PDF', onclick: run(() => open('add')) }));
  return li;
}

// ---- Import ----
let imported, job;
function chapterRow(c) {
  const preview = el('div', { className: 'preview', hidden: true });
  const start = el('input', { type: 'number', value: c.start + 1, min: 1, max: imported.pages.length, ariaLabel: 'Start page', required: true });
  const li = el('li', {}, el('input', { type: 'text', value: c.title, ariaLabel: 'Chapter title', required: true }),
    el('span', { className: 'note', textContent: 'Page', ariaHidden: 'true' }), start);
  if (c.check) {
    const warn = el('small', { className: 'check', textContent: 'Heading not found: check the start page.' });
    li.append(warn); start.oninput = () => warn.remove();
  }
  li.append(
    el('button', { type: 'button', className: 'btn', textContent: 'Preview', onclick: () => {
      if (!(preview.hidden = !preview.hidden)) {
        const i = Math.min(imported.pages.length - 1, Math.max(0, start.valueAsNumber - 1 || 0));
        const one = { start: i, end: i };
        preview.replaceChildren(
          el('strong', { textContent: `Main text, page ${i + 1}` }), el('p', { textContent: chapterText(imported.pages, one).slice(0, 700) || '(none)' }),
          el('strong', { textContent: 'Side notes on this page' }), el('p', { textContent: chapterText(imported.side, one).slice(0, 700) || '(none)' }));
      }
    } }),
    el('button', { type: 'button', className: 'btn danger', textContent: '✕', ariaLabel: 'Remove chapter', onclick: () => li.remove() }), preview);
  return li;
}
const duration = s => s == null ? '' : s < 90 ? 'about a minute left' : `about ${Math.round(s / 60)} minutes left`;
$('#file').onchange = run(async () => {
  const file = $('#file').files[0]; if (!file) return;
  job?.abort(); const mine = job = new AbortController();
  $('#review').hidden = true; imported = null;
  if (file.size > 95 * 1024 * 1024) return say('PDF must be under 95 MB.');
  $('#bar').hidden = false; say('Reading the PDF…');
  let pdf;
  try {
    pdf = await readPdf(file, v => { $('#bar').value = v; });
    let raw = pdf.pages, side = raw.map(() => []), all = raw;
    const scanned = raw.filter(l => l.join('').length >= 50).length < raw.length * 0.5;
    if (scanned) {
      $('#file').disabled = true; $('#cancel').hidden = false; $('#bar').value = 0;
      say('Scanned book: preparing text recognition…');
      const result = await recognise(pdf.doc, pdf.hash, { signal: mine.signal, onProgress: p => {
        $('#bar').value = p.done / p.total;
        say(`Scanned book: read ${p.done} of ${p.total} pages. ${duration(p.secondsLeft)} Keep this page open.`);
      } });
      raw = result.map(r => r.main); side = result.map(r => r.side); all = result.map(r => r.all);
    }
    const pages = cleanPages(raw);
    if (!pages.flat().join('').trim()) return say('No readable text was found in this PDF.');
    const { chapters, method } = detectChapters(pages, pdf.outline, all);
    imported = { file, pages, side, all, hash: pdf.hash };
    const at = readContents(all);
    $('#cfrom').value = at.first < 0 ? '' : at.first + 1; $('#cto').value = at.first < 0 ? '' : at.end + 1;
    $('#cfrom').max = $('#cto').max = all.length;
    $('#picker').open = false; $('#clines').replaceChildren(); $('#usepicked').hidden = true;
    $('#title').value = pdf.title || file.name.replace(/\.pdf$/i, ''); $('#author').value = pdf.author || '';
    $('#found').textContent = method === 'none' ? 'No chapters found automatically' : `${chapters.length} sections found (from ${method})`;
    $('#chapters').replaceChildren(...chapters.map(chapterRow));
    $('#review').hidden = false; say('');
  } catch (e) {
    if (!mine.signal.aborted) throw e;
    say('Stopped. Choose the same PDF again to continue where you left off.');
  } finally {
    await pdf?.close();
    if (job === mine) { $('#bar').hidden = true; $('#cancel').hidden = true; $('#file').disabled = false; $('#file').value = ''; }
  }
});
$('#cancel').onclick = () => { job?.abort(); say('Stopping after the current page…'); };
addEventListener('beforeunload', e => { if (!$('#cancel').hidden) e.preventDefault(); });
// Works for any layout: show the Contents lines and let the reader tick the chapters
function showLines() {
  const from = $('#cfrom').valueAsNumber, to = $('#cto').valueAsNumber || from;
  if (!(from >= 1 && to >= from && to <= imported.all.length && to - from < 30)) return say('Enter the page numbers where the Contents starts and ends.');
  say('');
  const lines = imported.all.slice(from - 1, to).flat().map(s => s.trim()).filter(s => /[\p{L}\p{N}]{2}/u.test(s));
  $('#clines').replaceChildren(...lines.map(text => el('li', {}, el('label', {}, el('input', { type: 'checkbox', value: text }), el('span', { textContent: text })))));
  $('#usepicked').hidden = !lines.length;
  if (!lines.length) say('No text was found on those pages.');
}
$('#showlines').onclick = showLines;
$('#usepicked').onclick = () => {
  const picked = [...$('#clines').querySelectorAll('input:checked')].map(i => i.value);
  if (!picked.length) return say('Tick at least one chapter.');
  const found = locatePicked(imported.all, picked, ($('#cto').valueAsNumber || $('#cfrom').valueAsNumber) - 1,
    [...$('#clines').querySelectorAll('input')].map(i => i.value));
  const list = found.map(s => ({ title: s.title, start: s.page, check: !s.confirmed }));
  if (list[0].start > 0) list.unshift({ title: 'Front matter', start: 0 });
  $('#found').textContent = `${list.length} sections (from your choices)`;
  $('#chapters').replaceChildren(...list.map(chapterRow));
  $('#picker').open = false; say(''); $('#found').scrollIntoView();
};
$('#addch').onclick = () => $('#chapters').append(chapterRow({ title: 'New chapter', start: 0 }));
$('#review').onsubmit = async ev => {
  ev.preventDefault();
  const rows = [...$('#chapters').children].map(li => { const [t, p] = li.querySelectorAll('input'); return { title: t.value, start: p.valueAsNumber - 1 }; }).sort((a, b) => a.start - b.start);
  if (!rows.length || rows.some((r, i) => i && r.start === rows[i - 1].start)) return say('Each chapter needs its own start page.');
  rows[0].start = 0; // nothing before the first chapter gets dropped
  const list = rows.map((r, i) => ({ ...r, end: (rows[i + 1]?.start ?? imported.pages.length) - 1 }))
    .map(c => ({ ...c, text: chapterText(imported.pages, c), side: chapterText(imported.side, c) })).filter(c => c.text);
  const button = ev.submitter; button.disabled = true; $('#bar').hidden = false; $('#bar').value = 0;
  try {
    say('Uploading the PDF…');
    const { id } = await api('books', { method: 'POST', body: { title: $('#title').value, author: $('#author').value, kind: $('#type').value, fileHash: imported.hash } });
    await api(`books/${id}/pdf`, { method: 'PUT', raw: imported.file });
    for (const [i, c] of list.entries()) {
      say(`Saving chapter ${i + 1} of ${list.length}…`);
      await api(`books/${id}/chapters/${i}`, { method: 'PUT', body: { title: c.title, text: c.text, side: c.side, startPage: c.start + 1, endPage: c.end + 1 } });
      $('#bar').value = (i + 1) / list.length;
    }
    await api(`books/${id}/finish`, { method: 'POST', body: { count: list.length } });
    await forget(imported.hash);
    $('#review').hidden = true; await open('mine'); say('Book saved.');
  } catch (e) { say(e.message + ' Press save to try again.'); }
  finally { button.disabled = false; $('#bar').hidden = true; }
};

// ---- Reader and progress ----
let current, timer, ready = false;
const sidePref = () => { try { return localStorage.getItem('sidenotes') === 'end'; } catch { return false; } };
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
  const { text, side } = await api(`books/${current.id}/chapters/${i}`);
  if (Number($('#chapter').value) !== i) return;
  $('#sidetext').textContent = side || ''; $('#sidepick').hidden = !side;
  $('#sidemode').value = sidePref() ? 'end' : 'off'; $('#sidenotes').hidden = !side || !sidePref();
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
$('#sidemode').onchange = () => {
  const on = $('#sidemode').value === 'end';
  try { localStorage.setItem('sidenotes', on ? 'end' : 'off'); } catch {}
  $('#sidenotes').hidden = !on || !$('#sidetext').textContent;
};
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
