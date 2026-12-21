import { readPdf } from './pdf.js';
import { cleanPages, detectChapters, chapterText, spans } from './chapters.js';
import { partsOf } from './parts.js';
import { courseQuestions } from './questions.js';
import { notInBook, closest, sort } from './review.js';
import { chip } from './stall.js';
import { recognise, arrange, usable, keepScan, forget } from './ocr.js';
import { readContents, locatePicked } from './contents.js';
import { makeAudio, previewVoice, VOICES } from './audio.js';
import { parse as parseSpeech, speakers as lineSpeakers, cast as castOf, assign as assignVoices } from './dialogue.js';
import { estimate, clock, wait } from './timing.js';
import * as offline from './offline.js';
import * as outbox from './outbox.js';
import * as course from './course.js';
import { openPages, warmViewer, viewerSaved } from './pages.js';
import { pageStarts, pageAt } from './follow.js';
import { percent, teachable } from './percent.js';
import { find } from './search.js';
import { readAloud, pickVoice, supported as canSpeak } from './readaloud.js';

const $ = s => document.querySelector(s);
const say = t => { $('#msg').textContent = t; };
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
let clerk, user, books = [], downloaded = new Set(), stale = new Set(), tab = 'mine';
const typeName = k => ({ course: 'Course', story: 'Story' })[k] || 'Book';
const noConnection = () => Object.assign(new Error('No connection. Reconnect to do this.'), { offline: true });
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { return null; } };

async function api(path, { method = 'GET', body, raw, type, blob } = {}) {
  if (!clerk) throw noConnection();
  let r;
  const send = async skipCache => {
    const headers = { authorization: `Bearer ${await clerk.session.getToken(skipCache ? { skipCache } : undefined)}` };
    if (body) headers['content-type'] = 'application/json';
    if (raw) headers['content-type'] = type;
    return fetch('/api/' + path, { method, headers, body: raw || (body && JSON.stringify(body)) });
  };
  try {
    r = await send();
    // A saved sign-in token can run out while the tab sits busy or asleep: fetch a new one and try once more
    if (r.status === 401) r = await send(true);
    if (blob && r.ok) return await r.blob();
  } catch { throw noConnection(); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: r.status });
  return data;
}
// Large files go up in pieces: one long request can outlast the sign-in token and be refused at the end
const PIECE = 5 * 1024 * 1024;
async function upload(path, file, type, progress) {
  if (file.size <= PIECE) return api(path, { method: 'PUT', raw: file, type });
  const started = await api(path, { method: 'POST' });
  const target = `${path}?upload=${encodeURIComponent(started.upload)}&file=${started.file}`, parts = [];
  for (let at = 0; at < file.size; at += PIECE) {
    parts.push(await api(`${target}&part=${parts.length + 1}`, { method: 'PUT', raw: file.slice(at, at + PIECE), type }));
    progress?.(Math.min(1, (at + PIECE) / file.size));
  }
  return api(target, { method: 'POST', body: { parts } });
}
const run = fn => (...a) => Promise.resolve(fn(...a)).catch(e => say(e.message));
const sync = () => outbox.flush((path, op) => api(path, { method: op.method, body: op.body }));
// Try the server first; use the downloaded copy when there is no connection
async function fresh(request, saved) {
  try { return await request(); }
  catch (e) { const copy = e.offline && await saved(); if (copy) return copy; throw e; }
}

function show(id) { for (const s of ['list', 'add', 'reader']) $('#' + s).hidden = s !== id; }
async function open(name) {
  sync(); endRebuild(); closePages(true); stopPreview();
  tab = name; say('');
  document.querySelectorAll('nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.tab === name));
  if (name === 'add') return show('add');
  show('list'); books = []; $('#books').replaceChildren(el('li', { className: 'note', textContent: 'Loading books…' }));
  const saved = await offline.books(user).catch(() => []);
  downloaded = new Set(saved.map(b => b.id)); stale = new Set();
  try {
    books = (await api('books?scope=' + name)).books;
    for (const b of books) if (downloaded.has(b.id) && (await offline.check(user, b.id, { revision: b.revision, audio: b.audio_count, art: b.art_count, scenes: b.scene_count, flows: b.flow_count }).catch(() => null))?.need.length) stale.add(b.id);
  }
  catch (e) {
    if (!e.offline) throw e;
    say('You are offline. Showing downloaded books.');
    books = saved.map(m => { const p = outbox.pending()[`books/${m.id}/progress`]?.body || m.progress;
      const progress = p ? { chapter_idx: p.chapter ?? p.chapter_idx, position: p.position } : null;
      return { ...m, chapter_count: m.chapters.length, chapter_idx: progress?.chapter_idx ?? null, percent: percent({ ...m, progress }), owned: 1, canDelete: false }; });
  }
  draw();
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
    el('p', { className: 'note', textContent: [b.author, b.kind === 'book' ? '' : typeName(b.kind)].filter(Boolean).join(', ') }),
    el('p', { className: 'note', textContent: [status, stale.has(b.id) ? 'download needs an update' : downloaded.has(b.id) ? 'downloaded' : ''].filter(Boolean).join(', ') }));
  if (b.chapter_count && (reading || b.percent)) info.append(el('p', { className: 'note', textContent: `${b.percent || 0}% complete` }),
    el('progress', { max: 100, value: b.percent || 0, ariaLabel: `${b.title}: ${b.percent || 0}% complete` }));
  const actions = el('div', { className: 'actions' });
  const action = (text, style, onclick) => actions.append(el('button', { className: `btn ${style}`, textContent: text, onclick: run(onclick) }));
  if (b.chapter_count) action(reading ? 'Continue' : 'Read', 'primary', () => read(b.id));
  if (stale.has(b.id)) action('Update download', '', async ({ target }) => {
    target.disabled = true;
    try { await download(b.id, b.title, f => { target.textContent = `Downloading ${Math.round(f * 100)}%`; }); }
    catch (e) { target.disabled = false; target.textContent = 'Update download'; throw e; }
    await open(tab); say(`"${b.title}" is up to date on this device.`);
  });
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
let imported, job, rebuilding;
function chapterRow(c) {
  const preview = el('div', { className: 'preview', hidden: true });
  const start = el('input', { type: 'number', value: c.start + 1, min: 1, max: imported.pages.length, ariaLabel: 'Start page', required: true });
  const li = el('li', {}, el('input', { type: 'text', value: c.title, ariaLabel: 'Chapter title', required: true }),
    el('span', { className: 'note', textContent: 'Page', ariaHidden: 'true' }), start);
  // Where the heading sits on its page; forgotten if the page number is changed
  if (c.headed) Object.assign(li.dataset, { page: c.start + 1, line: c.line || 0 });
  if (c.check) {
    const warn = el('small', { className: 'check', textContent: 'Heading not found: check the start page.' });
    li.append(warn); start.oninput = () => warn.remove();
  }
  li.append(
    el('button', { type: 'button', className: 'btn', textContent: 'Preview', onclick: () => {
      if (!(preview.hidden = !preview.hidden)) {
        const i = Math.min(imported.pages.length - 1, Math.max(0, start.valueAsNumber - 1 || 0));
        const one = { start: i, end: i, line: Number(li.dataset.page) === i + 1 ? Number(li.dataset.line) : 0 };
        preview.replaceChildren(
          el('strong', { textContent: `Main text, page ${i + 1}` }), el('p', { textContent: chapterText(imported.pages, one).slice(0, 700) || '(none)' }),
          el('strong', { textContent: 'Side notes on this page' }), el('p', { textContent: chapterText(imported.side, { start: i, end: i }).slice(0, 700) || '(none)' }));
      }
    } }),
    el('button', { type: 'button', className: 'btn danger', textContent: '✕', ariaLabel: 'Remove chapter', onclick: () => li.remove() }), preview);
  return li;
}
const duration = s => s == null ? '' : `${wait(s)} left`;
$('#file').onchange = run(async () => { const file = $('#file').files[0]; if (file) await importFile(file); });
async function importFile(file) {
  job?.abort(); const mine = job = new AbortController(), again = rebuilding;
  $('#review').hidden = true; imported = null;
  if (file.size > 95 * 1024 * 1024) return say('PDF must be under 95 MB.');
  $('#bar').hidden = false; say('Reading the PDF…');
  let pdf;
  try {
    pdf = await readPdf(file, v => { $('#bar').value = v; });
    let raw = pdf.pages, side = raw.map(() => []), all = raw;
    const scanned = raw.filter(l => l.join('').length >= 50).length < raw.length * 0.5;
    if (scanned) {
      let scan = again && await api(`books/${again.id}/scan`).catch(e => { if (e.status === 404) return null; throw e; });
      if (!usable(scan, raw.length)) {
        $('#file').disabled = true; $('#cancel').hidden = false; $('#bar').value = 0;
        say('Scanned book: preparing text recognition…');
        scan = keepScan(await recognise(pdf.doc, pdf.hash, { signal: mine.signal, onProgress: p => {
          $('#bar').value = p.done / p.total;
          say(`Scanned book: read ${p.done} of ${p.total} pages. ${duration(p.secondsLeft)} Keep this page open.`);
        } }));
        // Saved straight away, so a later rebuild never needs to scan again
        if (again) await api(`books/${again.id}/scan`, { method: 'PUT', body: scan }).then(() => forget(pdf.hash), () => {});
      }
      pdf.scan = scan;
      const result = arrange(scan.pages);
      raw = result.map(r => r.main); side = result.map(r => r.side); all = result.map(r => r.all);
    }
    const pages = cleanPages(raw);
    if (!pages.flat().join('').trim()) return say('No readable text was found in this PDF.');
    const { chapters, method } = detectChapters(pages, pdf.outline, all, pdf.deep);
    if (mine.signal.aborted) return;
    imported = { file, pages, side, all, hash: pdf.hash, scan: pdf.scan };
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
    say(again ? 'Stopped. Rebuild again to continue where you left off.' : 'Stopped. Choose the same PDF again to continue where you left off.');
  } finally {
    await pdf?.close();
    if (job === mine) { $('#bar').hidden = true; $('#cancel').hidden = true; $('#file').disabled = false; $('#file').value = ''; }
  }
}
// ---- Rebuilding a saved book from its stored PDF ----
function endRebuild() {
  if (!rebuilding) return;
  rebuilding = null; job?.abort(); imported = null;
  $('#review').hidden = $('#rebuildhead').hidden = true; $('#drop').hidden = $('#names').hidden = $('#auto').hidden = false;
  $('#title').required = true; $('#savebook').textContent = 'Save to library';
}
$('#rebuild').onclick = run(async () => {
  if (making) return say('Wait for the audio to finish, or stop it, before rebuilding.');
  const book = current, mine = rebuilding = { id: book.id, kind: book.kind, title: book.title };
  saveNote(); if (audioUrl) saveListen(); stopAudio(); closePages(true); ready = false;
  job?.abort(); $('#review').hidden = true; show('add'); scrollTo(0, 0);
  $('#drop').hidden = $('#names').hidden = $('#auto').hidden = true; $('#rebuildhead').hidden = false; $('#title').required = false;
  $('#rebuildtitle').textContent = `Rebuild "${book.title}"`; $('#savebook').textContent = 'Replace chapters';
  say('Getting the saved PDF…');
  const blob = await offline.pdf(user, book.id).catch(() => null) || await api(`books/${book.id}/pdf`, { blob: true });
  if (rebuilding !== mine) return;
  await importFile(new File([blob], 'book.pdf', { type: 'application/pdf' }));
  if (rebuilding === mine) $('#type').value = mine.kind;
});
$('#rebuildback').onclick = run(async () => { const { id } = rebuilding; endRebuild(); await read(id); });
async function replaceChapters(list) {
  const { id, kind, title } = rebuilding, newKind = $('#type').value, rev = crypto.randomUUID().replaceAll('-', '').slice(0, 20);
  for (const [i, c] of list.entries()) {
    say(`Saving chapter ${i + 1} of ${list.length}…`);
    await api(`books/${id}/draft/${rev}/${i}`, { method: 'PUT', body: { text: c.text, side: c.side } });
    $('#bar').value = (i + 1) / list.length;
  }
  say('Replacing the chapters…');
  await sync(); // changes still waiting belong to the old chapters, so send them first
  await api(`books/${id}/rebuild`, { method: 'POST', body: { rev, chapters: list.map(c => ({ title: c.title, startPage: c.start + 1, endPage: c.end + 1, chars: c.text.length })) } });
  if (newKind !== kind) await api('books/' + id, { method: 'PATCH', body: { kind: newKind } });
  endRebuild(); await read(id); say(`"${title}" was rebuilt: ${list.length} chapters.`);
}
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
  const rows = [...$('#chapters').children].map(li => {
    const [t, p] = li.querySelectorAll('input'), headed = Number(li.dataset.page) === p.valueAsNumber;
    return { title: t.value, start: p.valueAsNumber - 1, ...headed && { headed, line: Number(li.dataset.line) } };
  }).sort((a, b) => a.start - b.start);
  if (!rows.length || rows.some((r, i) => i && r.start === rows[i - 1].start)) return say('Each chapter needs its own start page.');
  rows[0].start = 0; rows[0].line = 0; // nothing before the first chapter gets dropped
  // Side notes are split by whole pages
  const whole = spans(rows.map(r => ({ start: r.start })), imported.pages.length);
  const list = spans(rows, imported.pages.length)
    .map((c, i) => ({ ...c, text: chapterText(imported.pages, c), side: chapterText(imported.side, whole[i]) })).filter(c => c.text);
  const button = ev.submitter; button.disabled = true; $('#bar').hidden = false; $('#bar').value = 0;
  try {
    if (rebuilding) return await replaceChapters(list);
    say('Uploading the PDF…');
    const { id } = await api('books', { method: 'POST', body: { title: $('#title').value, author: $('#author').value, kind: $('#type').value, fileHash: imported.hash } });
    await upload(`books/${id}/pdf`, imported.file, 'application/pdf', share => { $('#bar').value = share; say(`Uploading the PDF… ${Math.round(share * 100)}%`); });
    $('#bar').value = 0;
    for (const [i, c] of list.entries()) {
      say(`Saving chapter ${i + 1} of ${list.length}…`);
      await api(`books/${id}/chapters/${i}`, { method: 'PUT', body: { title: c.title, text: c.text, side: c.side, startPage: c.start + 1, endPage: c.end + 1 } });
      $('#bar').value = (i + 1) / list.length;
    }
    await api(`books/${id}/finish`, { method: 'POST', body: { count: list.length } });
    const saved = $('#title').value;
    // If saving the scan fails it stays on this device, ready for a rebuild
    const kept = !imported.scan || await api(`books/${id}/scan`, { method: 'PUT', body: imported.scan }).then(() => true, () => false);
    if (kept) await forget(imported.hash);
    if ($('#autoaudio').checked) pref(queueKey(), JSON.stringify([...queued(), { id, voice: $('#autovoice').value }]));
    $('#review').hidden = true; await open('mine'); say(`"${saved}" saved to the library.`);
    stopPreview(); runQueue();
  } catch (e) { say(e.message + ' Press save to try again.'); }
  finally { button.disabled = false; $('#bar').hidden = true; }
};

// ---- Reader and progress ----
let chapterBody = '', current, chapterIdx = 0, timer, ready = false, audioUrl, heardElsewhere, aloud;
const player = $('#audio');
const sidePref = () => pref('sidenotes') === 'end';
const path = (what, i = chapterIdx) => `books/${current.id}/${what}${['progress', 'listening'].includes(what) ? '' : '/' + i}`;
const later = () => { clearTimeout(timer); timer = setTimeout(sync, 1500); };
const listenKey = () => `listen:${user}:${current.id}:${current.revision ? `r${current.revision}:` : ''}${chapterIdx}`;
// Changes carry the chapter version they were made against
const change = (p, method, body = {}) => outbox.add(p, method, { ...body, rev: current.revision || 0 });
const sameChapters = (body, book) => (body?.rev || 0) === (book.revision || 0);
const keepState = () => current && offline.keepState(user, current.id, { notes: current.notes, done: current.done, progress: current.progress, lessons: current.lessons, scores: current.scores, reviews: current.reviews, listening: current.listening }).catch(() => {});
// Where the chapter text starts, and how far it scrolls
function textSpan() {
  const box = $('#text').getBoundingClientRect();
  return [box.top + scrollY, box.height - innerHeight];
}
function drawOverall() {
  const value = percent({ ...current, progress: current.progress });
  $('#overallbar').value = value;
  $('#overalltext').textContent = `${typeName(current.kind)} ${value}% complete`;
}
// Looking something up (a source, say) must not move the saved place
let peeking = false, modeBefore;
function remember(heard) {
  if (!current || !ready || peeking || $('#reader').hidden && player.paused) return;
  // While listening, the place in the audio counts; otherwise the place in the chapter text
  // Scrolling around a book page does not move the place; turning pages does
  if (heard === undefined && asPages()) return;
  // Scrolled away from the chapter text (to the question box or the notes) keeps the place where it was
  const box = $('#text').getBoundingClientRect();
  if (heard === undefined && (box.top > 120 || box.bottom < innerHeight / 2)) return;
  const [top, length] = textSpan();
  const position = Math.min(1, Math.max(0, (heard ?? (length > 0 ? (scrollY - top) / length : 0)) || 0)), at = Date.now();
  change(path('progress'), 'PUT', { chapter: chapterIdx, position, at });
  current.progress = { chapter_idx: chapterIdx, position, updated_at: at };
  drawOverall(); later();
}
// A book made of books (a Bible): a Book picker chooses which, the Chapter picker lists only that book's chapters
function fillPicker() {
  const parts = current.parts = partsOf(current.chapters);
  $('#part').hidden = !parts;
  if (parts) $('#part').replaceChildren(...parts.map((p, n) => new Option(p.name, n)));
  showPart(0);
}
function showPart(n) {
  const idxs = current.parts ? current.parts[n].idxs : current.chapters.map(c => c.idx);
  if (current.parts) $('#part').value = n;
  $('#chapter').replaceChildren(...idxs.map(i => new Option(chapterName(current.chapters[i]), i)));
}
function pickChapter(i) {
  const n = current.parts ? current.parts.findIndex(p => p.idxs.includes(i)) : 0;
  if (current.parts && n >= 0 && Number($('#part').value) !== n) showPart(n);
  $('#chapter').value = i;
}
const chapterName = c => `${current.done.includes(c.idx) ? '✓ ' : ''}${current.kind === 'course' ? `Module ${c.idx + 1}: ` : ''}${c.title}`;
async function loadBook(id) {
  const book = await fresh(() => api('books/' + id), () => offline.book(user, id));
  const copy = clerk && await offline.book(user, id).catch(() => null);
  if (offline.outdated(copy, book)) { await offline.remove(user, id); downloaded.delete(id); say('The chapters were rebuilt. Download the book again to read it offline.'); }
  const waiting = outbox.pending();
  book.done ||= []; book.art ||= []; book.scenes ||= {}; book.notes ||= {}; book.lessons ||= {}; book.scores ||= {}; book.flows ||= {}; book.reviews ||= {};
  for (const [p, op] of Object.entries(waiting)) { // show changes that have not reached the server yet
    const [, bid, what, i] = p.split('/');
    if (bid !== id || !sameChapters(op.body, book)) continue;
    if (what === 'notes') book.notes[i] = op.body.body;
    if (what === 'scores') book.scores[i] = op.body;
    if (what === 'reviews') book.reviews[i] = { ...book.reviews[i], status: op.body.status };
    if (what === 'done') book.done = book.done.filter(n => n !== Number(i)).concat(op.method === 'PUT' ? Number(i) : []);
  }
  offline.keepState(user, id, { notes: book.notes, done: book.done, lessons: book.lessons, flows: book.flows, scores: book.scores, reviews: book.reviews }).catch(() => {});
  return book;
}
async function loadChapter(i, position = 0, peek = false) {
  saveNote(); settle(); closePages(); setPeek(peek); strayed = false;
  if (audioUrl && !player.ended) pref(listenKey(), `${player.currentTime},${Date.now()}`);
  ready = false; stopAudio(); chapterIdx = i; pickChapter(i); $('#text').textContent = 'Loading…';
  const id = current.id;
  const { text, side } = await fresh(() => api(`books/${id}/chapters/${i}`), () => offline.chapter(user, id, i));
  if (chapterIdx !== i || current.id !== id) return;
  $('#sidetext').textContent = side || '';
  $('#sidemode').value = sidePref() ? 'end' : 'off';
  chapterBody = text; drawCast(); aloud?.load(listenKey().replace(/^listen:/, 'aloud:'), text); drawAloud();
  $('#text').textContent = text; $('#next').hidden = i >= current.chapters.length - 1;
  $('#note').value = current.notes[i] || ''; $('#notestate').textContent = '';
  drawModule(); drawOverall(); drawLesson(); drawTest(); drawFlow(); drawListen(); drawMode(); drawArt().catch(e => { $('#artnote').textContent = e.message; });
  const [top, length] = textSpan();
  scrollTo(0, !asPages() && position > 0.001 ? top + position * Math.max(0, length) : 0); ready = true;
  if (audioUrl == null) remember(position);
  if (asPages()) openPageView(position); // shows its own errors, and must not hold up audio
}
async function read(id) {
  await sync(); say('');
  current = await loadBook(id);
  $('#manage').hidden = !current.canDelete || !clerk; $('#manage').open = false; $('#newtype').value = current.kind;
  downloaded = new Set((await offline.books(user).catch(() => [])).map(b => b.id));
  $('#booktitle').textContent = current.title;
  fillPicker();
  show('reader'); drawDownload().catch(() => {});
  const waitingFor = what => { const b = outbox.pending()[`books/${id}/${what}`]?.body; return sameChapters(b, current) ? b : undefined; };
  const local = waitingFor('progress'), saved = current.progress;
  if (local && (!saved || local.at > saved.updated_at)) current.progress = { chapter_idx: local.chapter, position: local.position, updated_at: local.at };
  resetAsk();
  if (banks.get(bankKey(current))?.failed) banks.delete(bankKey(current)); // try the book's questions again
  const p = local && (!saved || local.at > saved.updated_at) ? local : saved && { chapter: saved.chapter_idx, position: saved.position };
  const heard = waitingFor('listening'), kept = current.listening;
  heardElsewhere = heard && (!kept || heard.at > kept.updated_at) ? heard : kept && { chapter: kept.chapter_idx, position: kept.position, at: kept.updated_at };
  await loadChapter(p?.chapter ?? 0, p?.position ?? 0);
}

// ---- Notes and course modules ----
let noteTimer, noteDirty = false;
function saveNote() {
  clearTimeout(noteTimer);
  if (!noteDirty || !current) return;
  noteDirty = false;
  const body = $('#note').value;
  current.notes[chapterIdx] = body;
  change(path('notes'), 'PUT', { body, at: Date.now() }); keepState();
  $('#notestate').textContent = navigator.onLine ? 'Saved' : 'Saved on this device. It will sync later.';
  later();
}
$('#note').oninput = () => { noteDirty = true; $('#notestate').textContent = ''; clearTimeout(noteTimer); noteTimer = setTimeout(saveNote, 800); };
function drawModule() {
  const isCourse = current.kind === 'course', done = current.done.includes(chapterIdx);
  $('#module').hidden = !isCourse;
  if (!isCourse) return;
  $('#donebtn').textContent = done ? 'Completed. Mark as not done' : 'Mark module complete';
  $('#donebtn').classList.toggle('primary', !done);
  const modules = teachable(current.chapters), finished = modules.filter(c => current.done.includes(c.idx)).length;
  $('#modules').max = modules.length || 1; $('#modules').value = finished;
  $('#modulecount').textContent = `${finished} of ${modules.length} modules complete`;
  $('#donebtn').hidden = current.chapters[chapterIdx].title === 'Front matter';
  [...$('#chapter').options].forEach(o => { o.textContent = chapterName(current.chapters[Number(o.value)]); });
}
$('#donebtn').onclick = () => {
  const done = current.done.includes(chapterIdx);
  current.done = done ? current.done.filter(n => n !== chapterIdx) : [...current.done, chapterIdx];
  change(path('done'), done ? 'DELETE' : 'PUT'); keepState(); drawModule(); drawOverall(); later();
};

// ---- Lessons, quizzes and the course test ----
const writing = new Set();
// score is the first try; learned means every question has since been answered correctly
function saveScore(key, score, total, learned) {
  const percent = learned ? 100 : Math.round(score / total * 100), best = Math.max(percent, current.scores[key]?.best || 0);
  const entry = current.scores[key] = { score, total, best };
  change(`books/${current.id}/scores/${key}`, 'PUT', { ...entry, at: Date.now() }); keepState(); later();
  return entry;
}
// Questions taken from the book's own text, worked out on this device once per book
const banks = new Map();
const bankKey = book => `${book.id}:${book.revision || 0}`;
function bankFor(book) {
  const key = bankKey(book);
  if (banks.has(key)) return banks.get(key);
  const entry = { found: null };
  banks.set(key, entry);
  bookTexts(book, () => {}).then(texts => {
    entry.texts = Object.fromEntries(texts.map(t => [t.idx, t.text]));
    entry.found = courseQuestions(texts.map(t => ({ ...t, title: book.chapters.find(c => c.idx === t.idx).title })));
  }).catch(() => { entry.failed = true; entry.found = { modules: {}, tests: [] }; }).finally(() => {
    if (current && bankKey(current) === key) { if (!quizOpen('#lessonbody')) drawLesson(); if (!quizOpen('#testarea')) drawTest(); }
  });
  return entry;
}
// A quiz being taken, or a question being checked, must not be redrawn from under the reader
const quizOpen = area => !!$(area).querySelector('form.quiz, .review');
// A module's AI questions, each marked if it cannot be found in the chapter
function aiQuestions(book, idx, entry) {
  const text = entry.texts?.[idx];
  return (book.lessons[idx]?.questions || []).map(q => ({ ...q, from: 'ai', problem: text ? notInBook(q, text) : '' }));
}
/** Takes a question out of scoring until it is checked. Works offline. */
function report(book, q) {
  const key = q.key;
  book.reviews[key] = { ...book.reviews[key], status: 'flagged' };
  change(`books/${book.id}/reviews/${key}`, 'PUT', { status: 'flagged' }); keepState(); later();
}
function drawLesson() {
  // Cover and copyright pages have nothing to teach
  $('#lesson').hidden = current.kind !== 'course' || current.chapters[chapterIdx].title === 'Front matter';
  if ($('#lesson').hidden) return $('#lessonbody').replaceChildren();
  const i = chapterIdx, book = current, key = `${book.id}/${i}`, online = !!clerk;
  const create = async replace => {
    if (writing.has(key)) return;
    writing.add(key); drawLesson();
    try {
      book.lessons[i] = (await api(`books/${book.id}/lessons/${i}${replace ? '?replace=1' : ''}`, { method: 'POST' })).lesson;
      if (replace) delete book.scores[i];
      say('');
    } catch (e) { say(e.message); if (current === book && chapterIdx === i) $('#lessonmsg').textContent = e.message; }
    finally {
      writing.delete(key); offline.keepState(user, book.id, { lessons: book.lessons }).catch(() => {});
      if (current === book && chapterIdx === i) { const failed = $('#lessonmsg').textContent; drawLesson(); $('#lessonmsg').textContent = failed; drawTest(); }
    }
  };
  const entry = bankFor(book), found = entry.found;
  const bank = found && { key: String(i), failed: entry.failed, ...found.modules[i], ai: aiQuestions(book, i, entry), reviews: book.reviews,
    passage: q => closest(q, entry.texts?.[i] || ''), tests: found.tests.map((t, n) => ({ ...t, key: `p${n + 1}` })).filter(t => t.idx === i) };
  $('#lessonmsg').textContent = '';
  $('#lessonbody').replaceChildren(...writing.has(key) ? [el('p', { className: 'note', textContent: 'Writing the lesson. This can take a minute or two.' })]
    : course.lesson(book.lessons[i], book.scores, bank, {
      create: online && (() => create(false)),
      replace: online && book.canDelete && (() => { if (confirm('Write a new lesson? It replaces the current one for everyone, and this module\'s quiz score starts over.')) create(true); }),
      score: saveScore,
      report: q => report(book, q),
      decide: online && book.canDelete ? async (item, status, q) => {
        const { question, options, answer, why, quote, test, from } = q || {};
        const saved = status === 'approved' ? { question, options, answer, why, quote, test, from } : undefined;
        await api(`books/${book.id}/reviews/${item.key}`, { method: 'PUT', body: { status, chapter: i, question: saved } });
        book.reviews[item.key] = { status, question: saved || book.reviews[item.key]?.question }; keepState();
      } : null,
      redraw: () => { drawLesson(); drawTest(); },
    }));
}
function drawTest() {
  if (current.kind !== 'course') return;
  const found = bankFor(current).found, book = current;
  const entry = bankFor(book);
  // Only checked questions are in the course test
  const modules = teachable(book.chapters).map(c => {
    const own = found?.modules[c.idx];
    const { approved } = sort([...aiQuestions(book, c.idx, entry), ...own?.book || [], ...own?.fill || []], book.reviews);
    return Object.fromEntries(['ai', 'book', 'fill'].map(k => [k, approved.filter(q => q.from === k)]));
  }).filter(m => m.ai.length || m.book.length || m.fill.length);
  const ready = modules.length >= 2;
  $('#testarea').replaceChildren();
  $('#testbtn').hidden = !ready;
  $('#testnote').textContent = ready ? course.scoreText(book.scores.final) || `Checked questions from ${modules.length} modules. Keep going until you have learned every one.` : 'The course test opens when two modules have checked questions.';
  $('#testbtn').onclick = () => {
    $('#testbtn').hidden = true;
    const pick = () => course.testQuestions(modules.map(m => course.mixed(m, 12)));
    $('#testarea').replaceChildren(course.quiz(pick(), (n, total, learned) => { $('#testnote').textContent = course.scoreText(saveScore('final', n, total, learned)); }, pick, q => report(book, q)));
  };
}

// ---- Questions about the book ----
let askTexts;
function resetAsk() { askTexts = null; $('#answers').replaceChildren(); $('#question').value = ''; $('#askmsg').textContent = ''; }
// All chapter text for searching, from the download when there is one
async function bookTexts(book, progress) {
  const out = [];
  for (const [n, c] of book.chapters.entries()) {
    if (c.title === 'Front matter') continue;
    progress(`Reading the book: ${n + 1} of ${book.chapters.length}…`);
    const saved = await offline.chapter(user, book.id, c.idx).catch(() => null) || await api(`books/${book.id}/chapters/${c.idx}`);
    out.push({ idx: c.idx, text: saved.text });
  }
  return out;
}
function answerCard(question, reply, found) {
  const used = reply.sources.length ? reply.sources : reply.found ? found.map((_, i) => i + 1) : [];
  const sources = used.map(n => {
    const p = found[n - 1], c = current.chapters[p.chapter];
    const where = `${c.title}${c.start_page ? `, in PDF pages ${c.start_page} to ${c.end_page}` : ''}`;
    return el('details', {}, el('summary', { textContent: `Source ${n}: ${where}` }), el('blockquote', { textContent: p.text.trim() }),
      el('button', { type: 'button', className: 'btn', textContent: 'Show in chapter', onclick: run(() => showSource(p.chapter, p.start, p.end)) }));
  });
  return el('div', { className: 'answer' }, el('h4', { textContent: question }),
    ...reply.answer.split(/\n+/).map(textContent => el('p', { textContent })), ...sources);
}
$('#askform').onsubmit = run(async ev => {
  ev.preventDefault();
  const book = current, question = $('#question').value.trim(), status = t => { if (current === book) $('#askmsg').textContent = t; };
  if (!question) return;
  $('#askbtn').disabled = true;
  try {
    const texts = askTexts || await bookTexts(book, status);
    if (current !== book) return;
    askTexts = texts;
    const found = find(question, texts);
    if (!found.length) return status('Nothing in this book matches those words. Try words the book would use.');
    status('Writing the answer…');
    const reply = await api(`books/${book.id}/ask`, { method: 'POST', body: { question, passages: found.map(({ chapter, start, end }) => ({ chapter, start, end })) } });
    if (current !== book) return;
    $('#answers').prepend(answerCard(question, reply, found)); $('#question').value = ''; status('');
  } catch (e) { status(e.message); }
  finally { $('#askbtn').disabled = false; }
});

// ---- Looking at a source, then going back ----
function setPeek(on) {
  peeking = on; $('#peek').hidden = !on;
  globalThis.CSS?.highlights?.delete('source');
}
/** Shows a passage of a chapter, marked, without losing the reader's place. */
async function showSource(i, start, end) {
  settle(true); closeAsk();
  if (!peeking) modeBefore = pref('readmode');
  pref('readmode', 'text'); // the passage is marked by its place in the text
  await loadChapter(i, 0, true);
  const node = $('#text').firstChild;
  if (!peeking || chapterIdx !== i || !node) return;
  const range = document.createRange();
  range.setStart(node, Math.min(start, node.length)); range.setEnd(node, Math.min(end, node.length));
  if (globalThis.Highlight && CSS.highlights) CSS.highlights.set('source', new Highlight(range));
  scrollTo(0, range.getBoundingClientRect().top + scrollY - 110);
}
$('#peekback').onclick = run(() => {
  const p = current.progress;
  pref('readmode', modeBefore || 'text');
  return loadChapter(p?.chapter_idx ?? 0, p?.position ?? 0);
});
$('#peekstay').onclick = () => { setPeek(false); remember(asPages() ? pagePlace() : undefined); };

// The question box can open over the page, so asking never moves the reader
function closeAsk() {
  if (!$('#ask').classList.contains('sheet')) return;
  $('#ask').classList.remove('sheet'); $('#ask').open = false; $('#askclose').hidden = true;
  $('#askfab').hidden = false;
}
$('#askfab').onclick = () => {
  settle(true);
  $('#ask').classList.add('sheet'); $('#ask').open = true; $('#askclose').hidden = false; $('#askfab').hidden = true;
  $('#question').focus({ preventScroll: true });
};
$('#askclose').onclick = closeAsk;
$('#ask').addEventListener('toggle', () => { if (!$('#ask').open) closeAsk(); });

// ---- Flowcharts ----
const charting = new Set();
function drawFlow(message = '') {
  const book = current, i = chapterIdx, flow = book.flows[i], key = `${book.id}/${i}`, online = !!clerk;
  const hidden = book.kind === 'story' || book.chapters[i].title === 'Front matter' || !flow && !online;
  $('#flow').hidden = hidden;
  if (hidden) return;
  const busy = charting.has(key);
  $('#drawflow').hidden = !!flow || !online; $('#drawflow').disabled = busy;
  $('#delflow').hidden = !flow || !online || !book.canDelete;
  $('#flownote').textContent = busy ? 'Drawing the flowchart. This can take a minute.' : message
    || (flow ? 'Drawn by AI from this chapter. Check each step against its source.' : 'Cloudflare AI looks for a step-by-step process in this chapter. Everyone shares the result.');
  $('#flowtitle').textContent = flow ? flow.title : 'Flowchart';
  const c = book.chapters[i], where = `${c.title}${c.start_page ? `, in PDF pages ${c.start_page} to ${c.end_page}` : ''}`;
  $('#flowsteps').replaceChildren(...(flow?.steps || []).map(s => el('li', {}, el('div', { className: 'step' },
    el('p', { textContent: s.label }),
    el('details', {}, el('summary', { textContent: 'Source' }), el('p', { className: 'note', textContent: where }), el('blockquote', { textContent: s.quote }),
      el('button', { type: 'button', className: 'btn', textContent: 'Show in chapter', onclick: run(() => showSource(i, s.start, s.end)) }))))));
}
$('#drawflow').onclick = run(async () => {
  const book = current, i = chapterIdx, key = `${book.id}/${i}`;
  if (charting.has(key)) return;
  charting.add(key); drawFlow();
  let message = '';
  try {
    const { flow } = await api(`books/${book.id}/flows/${i}`, { method: 'POST' });
    if (flow) book.flows[i] = flow; else message = 'No clear step-by-step process with sources was found in this chapter.';
    offline.keepState(user, book.id, { flows: book.flows }).catch(() => {});
  } catch (e) { message = e.message; }
  finally {
    charting.delete(key);
    if (current === book && chapterIdx === i) { drawFlow(message); drawDownload().catch(() => {}); }
  }
});
$('#delflow').onclick = run(async () => {
  const book = current, i = chapterIdx;
  if (!confirm('Remove this flowchart for everyone?')) return;
  await api(`books/${book.id}/flows/${i}`, { method: 'DELETE' });
  delete book.flows[i];
  offline.keepState(user, book.id, { flows: book.flows }).catch(() => {});
  if (current === book && chapterIdx === i) drawFlow();
});

// ---- Reading the book pages from the PDF ----
let pdfView, pageNo = 1, pageRun = 0;
const range = () => { const c = current.chapters[chapterIdx]; return [c.start_page || 1, c.end_page || c.start_page || 1]; };
const asPages = () => pref('readmode') === 'pages' && !!current.chapters[chapterIdx]?.start_page;
// The place in a chapter: 0 on its first page, 1 on its last
const pagePlace = () => { const [first, last] = range(); return last > first ? (pageNo - first) / (last - first) : 1; };
function closePages(release) {
  pageRun++; $('#pageview').hidden = true; $('#pagenote').textContent = '';
  if (release && pdfView) { pdfView.close(); pdfView = null; }
}
function drawMode() {
  const pages = asPages();
  $('#readmode').hidden = !current.chapters[chapterIdx].start_page;
  for (const [button, on] of [['#astext', !pages], ['#aspages', pages]]) { $(button).setAttribute('aria-pressed', on); $(button).classList.toggle('primary', on); }
  $('#pages').hidden = !pages; $('#text').hidden = pages;
  const side = !pages && !!$('#sidetext').textContent;
  $('#sidepick').hidden = !side; $('#sidenotes').hidden = !side || !sidePref();
}
async function showPage(n, record = true) {
  const [first, last] = range();
  pageNo = Math.min(last, Math.max(first, n));
  $('#pagenote').textContent = `PDF page ${pageNo}. This chapter covers pages ${first} to ${last}.`;
  $('#prevpage').disabled = pageNo <= first && !chapterIdx;
  $('#prevpage').textContent = pageNo <= first && chapterIdx ? 'Previous chapter' : 'Previous page';
  const end = pageNo >= last, more = chapterIdx < current.chapters.length - 1;
  $('#nextpage').disabled = end && !more; $('#nextpage').textContent = end && more ? 'Next chapter' : 'Next page';
  $('#nextpic').disabled = end;
  $('#pagecanvas').ariaLabel = `PDF page ${pageNo}`;
  $('#pageview').hidden = false; $('#pagebox').scrollTo(0, 0);
  if (record) remember(player.paused ? pagePlace() : undefined);
  await pdfView.draw(pageNo, $('#pagecanvas'), $('#pagebox').clientWidth || 360);
}
async function openPageView(position) {
  const book = current, mine = ++pageRun;
  try {
    if (pdfView?.book !== book.id) {
      $('#pagenote').textContent = 'Getting the book pages. Large books take a moment the first time.';
      const blob = await offline.pdf(user, book.id).catch(() => null) || await api(`books/${book.id}/pdf`, { blob: true });
      const opened = await openPages(blob);
      if (mine !== pageRun) return opened.close();
      pdfView?.close(); pdfView = { ...opened, book: book.id };
    }
    if (mine !== pageRun) return;
    const [first, last] = range();
    drawFollow();
    await showPage(first + Math.round(position * (last - first)));
    if (!player.paused) await followAudio();
  } catch (e) { if (mine === pageRun) $('#pagenote').textContent = `The pages could not be shown. ${e.message} You can still read as text.`; }
}
function setMode(mode) {
  settle(true);
  const place = current.progress?.chapter_idx === chapterIdx ? current.progress.position : 0;
  ready = false; pref('readmode', mode); closePages(); drawMode();
  if (mode === 'pages') { ready = true; return openPageView(place); }
  const [top, length] = textSpan();
  scrollTo(0, place > 0.001 ? top + place * Math.max(0, length) : 0); ready = true;
}
$('#astext').onclick = run(() => setMode('text'));
$('#aspages').onclick = run(() => setMode('pages'));
async function turn(step) {
  stray();
  const [first, last] = range(), n = pageNo + step;
  if (n >= first && n <= last) return showPage(n);
  const next = chapterIdx + step;
  if (!current.chapters[next]) return;
  await loadChapter(next, step > 0 ? 0 : 1);
  $('#readmode').scrollIntoView();
}
$('#prevpage').onclick = run(() => turn(-1));
$('#nextpage').onclick = run(() => turn(1));
$('#nextpic').onclick = run(async () => {
  stray();
  const mine = pageRun, [, last] = range();
  $('#nextpic').disabled = true; $('#pagenote').textContent = 'Looking for the next picture…';
  for (let n = pageNo + 1; n <= last; n++) {
    const found = await pdfView.hasPicture(n);
    if (mine !== pageRun) return;
    if (found) return showPage(n);
  }
  await showPage(pageNo, false); $('#pagenote').textContent = 'No more pictures found in this chapter. Drawings made of lines may not be detected.';
});
$('#zoom').onclick = () => {
  const on = $('#pagebox').classList.toggle('zoomed');
  $('#zoom').textContent = on ? 'Zoom out' : 'Zoom in'; $('#zoom').setAttribute('aria-pressed', on);
};

// ---- Turning the pages along with the audio ----
let strayed = false, places;
const following = () => pref('follow') !== 'off' && !strayed;
function drawFollow() {
  const has = !!current.chapters[chapterIdx]?.audio;
  $('#followpick').hidden = $('#follownote').hidden = !has;
  $('#follow').checked = following();
}
// Looking at another page while listening stops the pages being turned for you, until ticked again
function stray() { if (!player.paused && following()) { strayed = true; drawFollow(); } }
$('#follow').onchange = run(async () => { strayed = false; pref('follow', $('#follow').checked ? 'on' : 'off'); await followAudio(); });
async function followAudio() {
  const ready = () => following() && audioUrl && player.duration && asPages() && !$('#pageview').hidden && pdfView?.book === current.id;
  if (!ready()) return;
  const key = `${current.id}:${current.revision || 0}:${chapterIdx}`, [first, last] = range(), text = $('#text').textContent, view = pdfView;
  if (places?.key !== key) {
    // Worked out once for each chapter, from where each page's words fall in the text being read
    const mine = places = { key, starts: null };
    mine.starts = (async () => pageStarts(text, await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => view.text(first + i)))))();
    mine.starts.catch(() => { if (places === mine) places = null; });
  }
  const starts = await places.starts;
  if (places?.key !== key || !ready()) return;
  const n = first + pageAt(starts, player.currentTime / player.duration);
  if (n !== pageNo) await showPage(n, false);
}
for (const event of ['timeupdate', 'seeked', 'play']) player.addEventListener(event, () => { followAudio().catch(() => {}); });

// ---- Story pictures: a slideshow that changes with the audio ----
let artUrl, slides = null; // slides: { key, starts, urls } while a chapter has pictures
let videoBlob = null;
const clearVideo = () => { const v = $('#chaptervideo'); v.pause(); v.removeAttribute('src'); v.load(); v.hidden = true; videoBlob = null; };
async function loadVideo() {
  const book = current, i = chapterIdx;
  videoBlob ||= await api(`books/${book.id}/chapters/${i}/video`, { blob: true });
  if (current !== book || chapterIdx !== i) return null;
  return videoBlob;
}
$('#watch').onclick = async () => {
  const book = current, i = chapterIdx; $('#watch').disabled = true; noteArt('Loading the video…');
  try {
    const blob = await loadVideo(); if (!blob) return;
    stopAudio(); $('#artimage').hidden = true;
    const v = $('#chaptervideo'); v.src = URL.createObjectURL(blob); v.hidden = false; v.play().catch(() => {});
    noteArt('AI pictures timed to the audio. They are decoration and may not match the story.');
  } catch (e) { noteArt(e.message); } finally { $('#watch').disabled = false; }
};
$('#savevideo').onclick = async () => {
  const book = current, i = chapterIdx;
  try {
    const blob = await loadVideo(); if (!blob) return;
    const a = el('a', { href: URL.createObjectURL(blob), download: `${book.title} - ${book.chapters[i].title}.mp4`.replace(/[\\/:*?"<>|]+/g, ' ') });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (e) { noteArt(e.message); }
};
const clearShow = () => { slides = null; clearVideo(); if (artUrl) { artUrl.forEach(u => URL.revokeObjectURL(u)); artUrl = null; } };
const noteArt = text => { $('#artnote').textContent = text; };
async function drawArt() {
  const book = current, i = chapterIdx, here = () => current === book && chapterIdx === i;
  clearShow();
  const info = book.scenes?.[i], pictures = info?.ready > 0, old = book.art.includes(i);
  const story = book.kind === 'story' && book.chapters[i].title !== 'Front matter';
  $('#artimage').hidden = true; $('#artimage').removeAttribute('src');
  $('#drawart').hidden = !story || !clerk || (info && info.ready === info.total); $('#drawart').disabled = false;
  $('#drawart').textContent = pictures ? 'Draw the rest of the pictures' : 'Draw pictures for this chapter';
  $('#drawbook').hidden = !story || !clerk; $('#drawbook').disabled = false;
  $('#delart').hidden = !(pictures || old) || !clerk || !book.canDelete;
  $('#art').hidden = !story || !pictures && !old && !clerk;
  noteArt('');
  const complete = info && info.total > 0 && info.ready === info.total, video = book.chapters[i].video;
  $('#watch').hidden = $('#savevideo').hidden = !video; $('#watch').disabled = false;
  if (!story || !pictures && !old) return;
  noteArt('Loading pictures…');
  if (pictures) {
    const list = await offline.sceneList(user, book.id, i).catch(() => null) || await api(`books/${book.id}/scenes/${i}`);
    const ready = list.scenes.filter(s => s.ready), urls = [];
    for (const s of ready) {
      const blob = await offline.scene(user, book.id, i, s.n).catch(() => null) || await api(`books/${book.id}/scenes/${i}/${s.n}`, { blob: true });
      if (!here()) { urls.forEach(u => URL.revokeObjectURL(u)); return; }
      urls.push(URL.createObjectURL(blob));
    }
    artUrl = urls; slides = { key: `${book.id}:${i}`, chars: list.chars || book.chapters[i].char_count, starts: ready.map(s => s.start), urls, at: -1 };
    noteArt(video ? `AI pictures, ${ready.length} for this chapter. This chapter also has a video.` : complete && book.chapters[i].audio ? 'The pictures are drawn. The cloud helper is making the video and it appears here in a few minutes.' : `AI pictures, ${ready.length} for this chapter. They change as the chapter is read, are decoration, and may not match the story.`);
    followPicture(true);
    return;
  }
  const blob = await offline.art(user, book.id, i).catch(() => null) || await api(`books/${book.id}/art/${i}`, { blob: true });
  if (!here()) return;
  artUrl = [URL.createObjectURL(blob)]; $('#artimage').src = artUrl[0]; $('#artimage').hidden = false;
  noteArt('AI artwork. It is decoration, not part of the book, and may not match the story.');
}
/** Shows the picture for the part of the chapter being read, worked out from how far the audio has played. */
function followPicture(first) {
  if (!slides || slides.key !== `${current.id}:${chapterIdx}` || !$('#chaptervideo').hidden) return;
  const share = audioUrl && player.duration ? player.currentTime / player.duration : 0, at = share * slides.chars;
  let k = 0;
  while (k + 1 < slides.starts.length && slides.starts[k + 1] <= at) k++;
  if (k === slides.at) return;
  const image = $('#artimage'), put = () => { slides.at = k; image.src = slides.urls[k]; image.hidden = false; image.classList.remove('swap'); };
  if (first || image.hidden) return put();
  image.classList.add('swap'); setTimeout(() => { if (slides && slides.urls[k]) put(); }, 350);
}
for (const event of ['timeupdate', 'seeked', 'play']) player.addEventListener(event, () => followPicture());
/** Draws every missing picture for one chapter, one at a time, so the progress can be shown. */
async function drawScenes(book, i, label = '') {
  const here = () => current === book && chapterIdx === i;
  let step;
  do {
    step = await api(`books/${book.id}/scenes/${i}`, { method: 'POST' });
    book.scenes ||= {}; book.scenes[i] = { total: step.total, ready: step.drawn };
    if (current === book) noteArt(`${label}Drew ${step.drawn} of ${step.total} pictures. This takes a few seconds each.`);
  } while (!step.done);
  if (here()) await drawArt();
  if (current === book) await drawDownload();
}
$('#drawart').onclick = async () => {
  const book = current, i = chapterIdx;
  $('#drawart').disabled = $('#drawbook').disabled = true; noteArt('Planning the pictures…');
  try { await drawScenes(book, i); }
  catch (e) { if (current === book) { noteArt(e.message); $('#drawart').disabled = $('#drawbook').disabled = false; } }
};
$('#drawbook').onclick = async () => {
  const book = current;
  if (!confirm('Draw pictures for every chapter? The free daily AI allowance is limited, so a long book can take a few days. Drawing stops when the allowance runs out and can be continued tomorrow.')) return;
  $('#drawart').disabled = $('#drawbook').disabled = true;
  try {
    for (const [i, c] of book.chapters.entries()) {
      const info = book.scenes?.[i];
      if (c.title === 'Front matter' || (info && info.ready === info.total)) continue;
      const label = `Chapter ${i + 1} of ${book.chapters.length}. `;
      const step = async () => { let r; do { r = await api(`books/${book.id}/scenes/${i}`, { method: 'POST' }); (book.scenes ||= {})[i] = { total: r.total, ready: r.drawn }; if (current === book) noteArt(`${label}Drew ${r.drawn} of ${r.total} pictures.`); } while (!r.done); };
      await step();
    }
    if (current === book) { noteArt('All the pictures are drawn.'); await drawArt(); await drawDownload(); }
  } catch (e) { if (current === book) { noteArt(`${e.message} Pictures drawn so far are saved. Press the button again to continue.`); await drawArt().catch(() => {}); noteArt(`${e.message} Pictures drawn so far are saved. Press the button again to continue.`); } }
};
$('#delart').onclick = run(async () => {
  if (!confirm('Remove the pictures for this chapter for everyone?')) return;
  const book = current, i = chapterIdx;
  if (book.scenes?.[i]) { await api(`books/${book.id}/scenes/${i}`, { method: 'DELETE' }); await offline.dropScenes(user, book.id, i); delete book.scenes[i]; await offline.keepState(user, book.id, { scenes: book.scenes }); }
  if (book.art.includes(i)) {
    await api(`books/${book.id}/art/${i}`, { method: 'DELETE' });
    await offline.dropArt(user, book.id, i);
    book.art = book.art.filter(n => n !== i);
    await offline.keepState(user, book.id, { art: book.art });
  }
  if (current === book) { await drawDownload(); if (chapterIdx === i) await drawArt(); }
});
$('#newtype').onchange = run(async () => {
  const kind = $('#newtype').value;
  try { await api('books/' + current.id, { method: 'PATCH', body: { kind } }); }
  catch (e) { $('#newtype').value = current.kind; throw e; }
  current.kind = kind; offline.keepState(user, current.id, { kind }).catch(() => {});
  await loadChapter(chapterIdx, current.progress?.chapter_idx === chapterIdx ? current.progress.position : 0);
  say(`This is now listed as a ${typeName(kind).toLowerCase()}.`);
});

// ---- Listening ----
function stopAudio() {
  aloud?.stop();
  player.pause(); player.removeAttribute('src'); player.load();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = null;
}
function drawCloud() {
  const show = !!clerk && !!current.canDelete;
  $('#cloudpick').hidden = $('#cloudnote').hidden = !show;
  if (!show) return;
  const on = !!current.cloudVoice, ready = current.chapters.filter(c => c.audio).length, name = VOICES.find(v => v[0] === current.cloudVoice)?.[1] || current.cloudVoice;
  $('#cloudon').checked = on;
  $('#cloudnote').textContent = on
    ? `The cloud helper is making this book's audio in ${name}. ${ready} of ${current.chapters.length} chapters are ready. It starts within about 20 minutes and keeps going with all your devices off. Reopen the book to see new chapters.`
    : 'Uses the voice picked above for the whole book, with no character voices. It starts within about 20 minutes and keeps going with all your devices off.';
}
$('#cloudon').onchange = run(async () => {
  const want = $('#cloudon').checked ? $('#voice').value : null;
  try { await api(`books/${current.id}/cloud-audio`, { method: 'PUT', body: { voice: want } }); current.cloudVoice = want; }
  finally { drawCloud(); }
});
function drawListen() {
  const has = !!current.chapters[chapterIdx]?.audio;
  $('#loadaudio').hidden = !has || !!audioUrl;
  $('#player').hidden = !audioUrl;
  $('#make').hidden = !clerk || current.chapters.every(c => c.audio);
  $('#makeone').hidden = has;
  $('#delaudio').hidden = !has || !current.canDelete || !clerk;
  drawFollow(); drawMaking(); drawCloud();
  $('#listennote').textContent = has ? '' : clerk ? 'No audio for this chapter yet.' : 'This chapter has no downloaded audio.';
}
async function playAudio() {
  setPeek(false);
  const id = current.id, i = chapterIdx;
  $('#loadaudio').disabled = true; $('#listennote').textContent = 'Loading audio…';
  try {
    const blob = await offline.audio(user, id, i).catch(() => null) || await api(`books/${id}/chapters/${i}/audio`, { blob: true });
    if (current.id !== id || chapterIdx !== i) return;
    stopAudio(); audioUrl = URL.createObjectURL(blob); player.src = audioUrl;
    // This device's listening place, unless a newer place was saved somewhere else
    const [at, when] = (pref(listenKey()) || '').split(',').map(Number);
    const other = heardElsewhere?.chapter === i && (!at || heardElsewhere.at > when + 60000) ? heardElsewhere.position : null;
    player.onloadedmetadata = () => {
      const seconds = other == null ? at : other > 0.01 && other < 0.98 ? other * player.duration : 0;
      if (seconds && Number.isFinite(seconds)) player.currentTime = seconds;
      player.playbackRate = Number($('#speed').value);
    };
    if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: current.chapters[i].title, artist: current.author || '', album: current.title });
    drawListen();
    await player.play().catch(() => {}); // some phones need a second tap
  } finally { $('#loadaudio').disabled = false; }
}
$('#loadaudio').onclick = run(playAudio);
// ---- Read aloud now: the device's own voice, nothing saved ----
const speaks = canSpeak(window);
if (speaks) aloud = readAloud({
  synth: speechSynthesis, Utterance: SpeechSynthesisUtterance,
  store: { get: k => pref(k), set: (k, v) => pref(k, v), remove: k => pref(k, null) },
  onchange: ({ error }) => { drawAloud(); if (error) $('#aloudnote').textContent = 'The device voice stopped. Tap Read aloud now to try again.'; },
});
function drawAloud() {
  $('#aloud').hidden = !speaks || !chapterBody.trim();
  if (!aloud || $('#aloud').hidden) return;
  const { state, index, total } = aloud;
  $('#aloudplay').textContent = state === 'playing' ? 'Pause' : state === 'paused' || index ? 'Resume reading aloud' : 'Read aloud now (device voice)';
  $('#aloudplay').classList.toggle('primary', state === 'playing');
  $('#aloudstop').hidden = state === 'stopped';
  $('#aloudtop').hidden = !index;
  $('#aloudnote').textContent = state === 'stopped' && !index ? '' : `${state === 'playing' ? 'Reading' : 'Stopped at'} part ${index + 1} of ${total}.`;
  $('#aloudwarn').hidden = pickVoice(speechSynthesis.getVoices()).local;
}
if (speaks) {
  speechSynthesis.addEventListener?.('voiceschanged', () => drawAloud());
  $('#aloudspeed').value = pref('aloudspeed') || '1';
  $('#aloudspeed').onchange = () => { pref('aloudspeed', $('#aloudspeed').value); aloud.setRate($('#aloudspeed').value); };
  aloud.setRate($('#aloudspeed').value);
  $('#aloudplay').onclick = () => { // starts only from a tap; saved audio and the device voice never play together
    if (aloud.state === 'playing') return aloud.pause();
    setPeek(false); player.pause();
    aloud.setVoice(pickVoice(speechSynthesis.getVoices()).voice);
    aloud.play();
  };
  $('#aloudstop').onclick = () => aloud.stop();
  $('#aloudtop').onclick = () => aloud.restart();
  player.addEventListener('play', () => aloud.stop());
  addEventListener('pagehide', () => aloud.stop());
}
let lastSaved = 0;
function saveListen() {
  if (!audioUrl || !player.duration) return;
  const at = Date.now(), position = Math.min(1, player.currentTime / player.duration);
  pref(listenKey(), `${player.currentTime},${at}`);
  current.listening = { chapter_idx: chapterIdx, position, updated_at: at };
  change(path('listening'), 'PUT', { chapter: chapterIdx, position, at }); remember(position); keepState();
}
// Time actually spent listening, for the owner-only Life link (the server ignores everyone else).
// Sent when you pause, finish a chapter or leave, once a minute or more has built up.
let heardMs = 0, heardTick = 0;
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function flushHeard() {
  heardTick = 0;
  if (!current || heardMs < 60000) return;
  const minutes = Math.min(600, Math.round(heardMs / 60000)); heardMs = 0;
  const p = path('reading-log'), waiting = outbox.pending()[p];
  // A log still waiting for this chapter keeps its minutes; the newest one is the one that is sent
  const body = waiting && waiting.method === 'POST' && waiting.body.date === localDay() ? { ...waiting.body, minutes: waiting.body.minutes + minutes } : { minutes, date: localDay(), at: Date.now() };
  outbox.add(p, 'POST', { ...body, rev: current.revision || 0 }); later();
}
player.addEventListener('timeupdate', () => {
  if (player.paused) return;
  const now = Date.now();
  if (heardTick && now - heardTick < 2500) heardMs += now - heardTick;
  heardTick = now;
});
for (const event of ['pause', 'ended', 'seeking']) player.addEventListener(event, () => { if (event === 'seeking') heardTick = 0; else flushHeard(); });
addEventListener('pagehide', flushHeard);
player.ontimeupdate = () => { if (!player.paused && Date.now() - lastSaved > 5000) { lastSaved = Date.now(); saveListen(); } };
player.onpause = () => { if (!player.ended) saveListen(); };
let autoplay = pref('autoplay') === 'on';
function drawAutoplay() {
  $('#autoplay').textContent = `Autoplay chapters: ${autoplay ? 'on' : 'off'}`;
  $('#autoplay').setAttribute('aria-pressed', autoplay); $('#autoplay').classList.toggle('primary', autoplay);
}
$('#autoplay').onclick = run(async () => {
  autoplay = !autoplay; pref('autoplay', autoplay ? 'on' : 'off'); drawAutoplay();
  // Turning it on starts this chapter, so one tap is enough
  if (autoplay && current.chapters[chapterIdx]?.audio) { if (audioUrl) await player.play().catch(() => {}); else await playAudio(); }
});
drawAutoplay();
player.onended = run(async () => {
  pref(listenKey(), null);
  const next = chapterIdx + 1;
  if (!autoplay || $('#reader').hidden || !current.chapters[next]) return;
  await loadChapter(next);
  if (current.chapters[next].audio) await playAudio();
  else say(`Autoplay stopped: "${current.chapters[next].title}" has no audio yet.`);
});
$('#speed').value = pref('speed') || '1';
$('#speed').onchange = () => { pref('speed', $('#speed').value); player.playbackRate = Number($('#speed').value); };
$('#delaudio').onclick = run(async () => {
  if (!confirm('Delete the audio for this chapter for everyone?')) return;
  await api(`${path('chapters')}/audio`, { method: 'DELETE' });
  await offline.dropAudio(user, current.id, chapterIdx);
  current.chapters[chapterIdx].audio = 0; stopAudio(); pref(listenKey(), null); drawListen();
  await offline.keepState(user, current.id, { chapters: current.chapters }); await drawDownload();
});

// ---- Making audio, one chapter at a time ----
let making;
$('#voice').replaceChildren(...VOICES.map(([v, name]) => new Option(name, v)));
$('#voice').value = pref('voice') || VOICES[0][0];
$('#autovoice').replaceChildren(...VOICES.map(([v, name]) => new Option(name, v)));
$('#autovoice').value = $('#voice').value;
for (const [id, other] of [['voice', 'autovoice'], ['autovoice', 'voice']])
  $('#' + id).onchange = () => { $('#' + other).value = $('#' + id).value; pref('voice', $('#' + id).value); stopPreview(); };
// On by default on a computer; phones are slower, so there it waits to be asked
$('#autoaudio').checked = pref('autoaudio') ? pref('autoaudio') === 'on' : !matchMedia('(pointer: coarse)').matches;
$('#autoaudio').onchange = () => pref('autoaudio', $('#autoaudio').checked ? 'on' : 'off');
const graphics = Promise.resolve(navigator.gpu?.requestAdapter()).then(a => { if (a) { $('#fastpick').hidden = false; $('#fast').checked = pref('fast') !== 'off'; drawMaking(); } }).catch(() => {});
$('#fast').onchange = () => { pref('fast', $('#fast').checked ? 'on' : 'off'); drawMaking(); };
const useFast = () => $('#fast').checked && !$('#fastpick').hidden;
const speedKey = fast => `secondsPerCharacter:${fast ? 'fast' : 'standard'}`;
// What to expect before pressing a button, using this device's own speed once it has been measured
function drawMaking() {
  $('#makeone').disabled = $('#makeall').disabled = !!making || !!previewing;
  $('#preview').disabled = $('#autopreview').disabled = !!making;
  if (!current) return;
  if (making) { $('#estimate').textContent = 'Audio is being made. Its progress is at the bottom of the screen.'; return; }
  const fast = useFast(), measured = Number(pref(speedKey(fast))) || 0;
  const here = current.chapters[chapterIdx], rest = current.chapters.filter(c => !c.audio);
  const time = list => wait(estimate(list.reduce((n, c) => n + (c.char_count || 0), 0), fast, measured));
  $('#estimate').textContent = [!here?.audio && here?.char_count ? `This chapter: ${time([here])}.` : '',
    rest.length ? `All ${rest.length} remaining: ${time(rest)}.` : '', measured ? '' : 'These are rough until this device has made some audio.'].filter(Boolean).join(' ');
}


// ---- Character voices ----
// Kept on this device, per book: whether it is on, each character's voice, and the reader's corrections per chapter.
const castKey = id => `cast:${id}`;
const castGet = id => { try { return { on: false, voices: {}, fixes: {}, ...JSON.parse(pref(castKey(id))) }; } catch { return { on: false, voices: {}, fixes: {} }; } };
const castSet = (id, s) => pref(castKey(id), JSON.stringify(s));
/** What the audio maker needs for one chapter, or null when the book reads in one voice. */
function castPlan(id, idx) {
  const s = castGet(id);
  return s.on ? { voices: s.voices, fixes: s.fixes[idx] || {} } : null;
}
function drawCast() {
  if (!current) return;
  const id = current.id, s = castGet(id), idx = chapterIdx;
  $('#cast').checked = s.on; $('#castbox').hidden = !s.on;
  if (!s.on) return;
  const { lines } = parseSpeech(chapterBody), fixes = s.fixes[idx] || {};
  if (!lines.length) { $('#castnote').textContent = 'No spoken lines were found in this chapter, so the narrator reads all of it.'; $('#castlist').replaceChildren(); $('#castlines').replaceChildren(); $('#castpreview').disabled = true; return; }
  $('#castpreview').disabled = false;
  const names = castOf(lines, fixes).map(c => c.name);
  s.voices = assignVoices(names, s.voices, VOICES.map(v => v[0]), $('#voice').value);
  castSet(id, s);
  const save = () => { castSet(id, s); drawCast(); };
  const voiceBox = (value, onchange) => { const b = el('select', { onchange: () => onchange(b.value) }, ...VOICES.map(([v, n]) => new Option(n, v))); b.value = value; return b; };
  $('#castnote').textContent = `${lines.length} spoken lines and ${names.length} ${names.length === 1 ? 'character' : 'characters'} found in this chapter. Choose a voice for each. The narrator uses the voice picked above.`;
  $('#castlist').replaceChildren(...castOf(lines, fixes).map(c => el('label', {}, `${c.name} (${c.count} ${c.count === 1 ? 'line' : 'lines'}) `, voiceBox(s.voices[c.name], v => { s.voices[c.name] = v; castSet(id, s); }))));
  const who = lineSpeakers(lines, fixes);
  $('#castlines').replaceChildren(...lines.slice(0, 60).map(l => {
    const pick = el('select', { onchange: () => { (s.fixes[idx] ||= {})[l.n] = pick.value; save(); } },
      new Option('Narrator', ''), ...[...new Set([...names, ...(who[l.n] ? [who[l.n]] : [])])].map(n => new Option(n, n)), new Option('Someone else…', '\u0000'));
    pick.value = who[l.n] || '';
    pick.onchange = () => {
      let name = pick.value;
      if (name === '\u0000') { name = (prompt('Who says this line?') || '').trim().slice(0, 40); if (!name) return drawCast(); }
      (s.fixes[idx] ||= {})[l.n] = name; s.voices = assignVoices([name].filter(Boolean), s.voices, VOICES.map(v => v[0]), $('#voice').value); save();
    };
    return el('div', { className: 'castline' }, el('p', { textContent: `“${l.text.slice(0, 160)}${l.text.length > 160 ? '…' : ''}”` }), pick);
  }), ...(lines.length > 60 ? [el('p', { className: 'note', textContent: `Showing the first 60 of ${lines.length} lines.` })] : []));
}
$('#cast').onchange = () => { if (!current) return; const s = castGet(current.id); s.on = $('#cast').checked; castSet(current.id, s); drawCast(); };
$('#voice').addEventListener('change', () => { if (current) drawCast(); });
let castPreviewing;
$('#castpreview').onclick = run(async () => {
  if (castPreviewing) return castPreviewing.abort();
  if (making || previewing) return;
  const id = current.id, idx = chapterIdx, plan = castPlan(id, idx), { lines } = parseSpeech(chapterBody);
  // About a minute from the first spoken line, cut at a paragraph
  const from = chapterBody.lastIndexOf('\n', chapterBody.indexOf(lines[0].text)) + 1, sample = chapterBody.slice(from, from + 700).replace(/[^\n]*$/, m => (chapterBody.length > from + 700 ? '' : m));
  const mine = castPreviewing = new AbortController(), started = Date.now(), note = $('#castpreviewnote');
  $('#castpreview').textContent = 'Stop';
  try {
    const result = await makeAudio({ key: `castpreview:${id}:${idx}`, text: sample || chapterBody.slice(from, from + 700), voice: $('#voice').value, plan, fast: useFast(), signal: mine.signal,
      onProgress: p => { note.textContent = p.stage === 'download' ? `Downloading the voice (first time only): ${Math.round(p.model * 100)}%.` : `Making the sample: ${p.part || 0} of ${p.parts || '?'} parts. ${clock((Date.now() - started) / 1000)}`; } });
    await result.forget();
    $('#castsample').src = URL.createObjectURL(result.blob); $('#castsample').hidden = false; note.textContent = 'Sample ready.';
    player.pause(); await $('#castsample').play().catch(() => { note.textContent = 'Sample ready. Press play.'; });
  } catch (e) { note.textContent = mine.signal.aborted ? 'Stopped.' : e.message; }
  finally { castPreviewing = null; $('#castpreview').textContent = "Hear this chapter's first lines"; }
});

// ---- Voice preview ----
let previewing, previewUrl;
// The same preview works while adding a book and inside a saved one
const previews = [['#preview', '#previewnote', '#sample', '#voice'], ['#autopreview', '#autopreviewnote', '#autosample', '#autovoice']];
function stopPreview() {
  previewing?.abort(); previewing = null;
  for (const [button, note, sample] of previews) { $(sample).pause(); $(sample).hidden = true; $(note).textContent = ''; $(button).textContent = 'Preview this voice'; }
  drawMaking();
}
for (const [button, note, sample, pick] of previews) $(button).onclick = run(async () => {
  if (previewing) return stopPreview();
  if (making) return;
  stopPreview();
  const mine = previewing = new AbortController(), started = Date.now();
  let stage = '';
  const show = () => { $(note).textContent = `${stage} ${clock((Date.now() - started) / 1000)}`; };
  const tick = setInterval(show, 1000);
  $(button).textContent = 'Stop preview'; drawMaking();
  try {
    const blob = await previewVoice({ voice: $(pick).value, fast: useFast(), signal: mine.signal, onProgress: p => {
      stage = p.stage === 'download' ? `Downloading the voice (first time only): ${Math.round(p.model * 100)}%.` : p.stage === 'speaking' ? 'Making the sample.' : 'Starting the voice.';
      show();
    } });
    clearInterval(tick);
    if (previewing !== mine) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(blob); $(sample).src = previewUrl; $(sample).hidden = false;
    $(note).textContent = 'Sample ready.';
    player.pause(); await $(sample).play().catch(() => { $(note).textContent = 'Sample ready. Press play.'; });
  } catch (e) { if (previewing === mine) $(note).textContent = e.message; }
  finally {
    clearInterval(tick);
    if (previewing === mine) { previewing = null; $(button).textContent = 'Preview this voice'; drawMaking(); }
    runQueue();
  }
});

// ---- Audio started automatically for books added on this device ----
const queueKey = () => `autoaudio:${user}`;
const queued = () => { try { return JSON.parse(pref(queueKey())) || []; } catch { return []; } };
const unqueue = id => { const rest = queued().filter(j => j.id !== id); pref(queueKey(), rest.length ? JSON.stringify(rest) : null); };
function runQueue() {
  if (!clerk || !navigator.onLine || making || previewing || !queued().length) return;
  const start = async lock => {
    await graphics; // know whether the graphics chip is there before choosing how to make it
    if (!lock || making || previewing) return; // another tab of the app is already doing it
    const { id, voice } = queued()[0] || {};
    if (!id) return;
    let book;
    try { book = await api('books/' + id); }
    catch (e) { if (e.status !== 404) return; unqueue(id); return start(lock); }
    const list = book.chapters.filter(c => !c.audio);
    if (!list.length) { unqueue(id); return start(lock); }
    // A failed job stays queued for the next time the app opens; a finished or stopped one does not
    const outcome = await create(id, book.title, list, voice);
    if (outcome && outcome !== 'failed') unqueue(id);
    if (outcome === 'done') return start(lock);
  };
  (navigator.locks ? navigator.locks.request('library-audio', { ifAvailable: true }, start) : start(true)).catch(() => {});
}
async function create(bookId, title, list, voice = $('#voice').value) {
  if (making || previewing) return;
  stopPreview();
  const job = making = new AbortController();
  const graphicsChip = chip(useFast());
  let fast = graphicsChip.use(), slower = '';
  let outcome = 'failed';
  const status = t => { $('#jobtext').textContent = t; };
  const started = Date.now();
  let moved = started, left = null;
  // A running clock shows the app is working even while one part takes a long time
  const tick = () => {
    const quiet = (Date.now() - moved) / 1000;
    $('#jobtime').textContent = [`Running ${clock((Date.now() - started) / 1000)}`, left == null ? '' : duration(left),
      quiet > 180 ? `no new progress for ${clock(quiet)}. A stuck part is restarted automatically` : ''].filter(Boolean).join(', ') + '.' + slower;
  };
  const timer = setInterval(tick, 1000);
  $('#job').hidden = false; $('#job').classList.add('busy'); $('#jobbar').removeAttribute('value'); $('#jobstop').textContent = 'Stop';
  status(`"${title}". Preparing…`); tick(); drawMaking();
  let revision;
  const made = [], name = c => `${current?.id === bookId && current.kind === 'course' ? `Module ${c.idx + 1}: ` : ''}${c.title}`;
  const names = list.map(name);
  try {
    for (const [n, c] of list.entries()) {
      const label = `"${title}", ${names[n]}${list.length > 1 ? ` (chapter ${n + 1} of ${list.length})` : ''}`;
      status(`${label}. Preparing…`); left = null;
      const latest = await api('books/' + bookId);
      revision ??= latest.revision;
      const rebuilt = () => new Error('The chapters were rebuilt, so this list is out of date. Start again.');
      if (latest.revision !== revision) throw rebuilt();
      if (!latest.chapters[c.idx]?.audio) {
        const { text } = await api(`books/${bookId}/chapters/${c.idx}`);
        // Each chapter gives the graphics chip a fresh chance, unless it has just failed twice running
        const tried = fast = graphicsChip.use(), after = list.length - n - 1;
        if (tried) slower = '';
        const plan = castPlan(bookId, c.idx);
        if (plan) { // characters in chapters not opened yet still get voices, and keep them in later chapters
          const s = castGet(bookId);
          s.voices = plan.voices = assignVoices(castOf(parseSpeech(text).lines, plan.fixes).map(x => x.name), s.voices, VOICES.map(v => v[0]), voice); castSet(bookId, s);
        }
        const result = await makeAudio({ key: `${bookId}:${c.idx}`, text, voice, plan, fast, signal: job.signal, onProgress: p => {
          moved = Date.now(); left = p.secondsLeft ?? null;
          if (p.stage === 'slower') {
            fast = false;
            slower = ` The graphics chip kept failing, so this chapter is carrying on without it. It will be slower.${graphicsChip.failedLast() ? ' It stays off for the rest of this job.' : after ? ' The next chapter tries it again.' : ''}`;
            return tick();
          }
          if (p.secondsPerCharacter) pref(speedKey(p.fast), String(p.secondsPerCharacter));
          if (p.stage === 'download') { $('#jobbar').value = p.model; return status(`Downloading the voice (first time only): ${Math.round(p.model * 100)}%`); }
          if (p.stage === 'starting') { $('#jobbar').removeAttribute('value'); return status(`${label}. Starting the voice. This can take a minute…`); }
          $('#jobbar').value = p.fraction;
          const finished = p.stage === 'done' ? p.part : p.part - 1, share = p.fraction * 100;
          status(`${label}. ${finished} of ${p.parts} parts made (${share && share < 10 ? share.toFixed(1) : Math.floor(share)}%)${finished < p.parts ? `, making part ${finished + 1}` : ''}.`);
          tick();
        } });
        graphicsChip.ran(tried, result.fast); fast = result.fast;
        if (result.blob.size > 95 * 1024 * 1024) throw new Error(`"${c.title}" is too long to save as one audio file. Split it into smaller chapters.`);
        status(`${label}. Saving…`); moved = Date.now(); left = null;
        if ((await api('books/' + bookId)).revision !== revision) throw rebuilt();
        try { await upload(`books/${bookId}/chapters/${c.idx}/audio`, result.blob, 'audio/mpeg', () => { moved = Date.now(); }); }
        catch (e) { if (e.status !== 409) throw e; } // someone else saved it first
        await result.forget();
      }
      made.push(names[n]);
      if (current?.id === bookId) { current.chapters[c.idx].audio = 1; if (chapterIdx === c.idx) drawListen(); drawDownload().catch(() => {}); }
    }
    $('#jobbar').value = 1; outcome = 'done';
    status(`Audio is ready for "${title}": ${made.length === 1 ? made[0] : `${made.length} chapters, ${made[0]} to ${made.at(-1)}`}.`);
  } catch (e) {
    if (!$('#jobbar').hasAttribute('value')) $('#jobbar').value = 0;
    if (job.signal.aborted) outcome = 'stopped';
    status(job.signal.aborted ? `Stopped making audio for "${title}". Create audio again to continue where you left off.`
      : `Audio for "${title}" stopped. ${e.message} ${fast ? 'If this repeats, untick the graphics chip. ' : ''}Finished parts are kept: create audio again to continue.`);
  } finally {
    clearInterval(timer); making = null;
    $('#job').classList.remove('busy'); $('#jobtime').textContent = `Ran for ${clock((Date.now() - started) / 1000)}.`;
    $('#jobstop').textContent = 'Close'; drawMaking();
  }
  return outcome;
}
$('#jobstop').onclick = () => { if (making) making.abort(); else $('#job').hidden = true; };
// A run over the whole book is kept in the waiting list while it works, so a refresh carries on where it stopped
async function make(list, whole = false) {
  if (making || previewing) return;
  const { id, title } = current, voice = $('#voice').value;
  if (whole) pref(queueKey(), JSON.stringify([...queued().filter(j => j.id !== id), { id, voice }]));
  const outcome = await create(id, title, list, voice);
  if (whole && outcome && outcome !== 'failed') unqueue(id);
  if (outcome === 'done') runQueue();
}
$('#makeone').onclick = run(() => make([current.chapters[chapterIdx]]));
$('#makeall').onclick = run(() => make(current.chapters.filter(c => c.idx >= chapterIdx && !c.audio).concat(current.chapters.filter(c => c.idx < chapterIdx && !c.audio)), true));

// ---- Offline copies ----
async function drawDownload() {
  const book = current, have = downloaded.has(book.id);
  $('#download').hidden = !clerk; $('#undownload').hidden = !have;
  $('#download').textContent = 'Download for offline'; $('#download').classList.remove('primary');
  $('#offlinecheck').textContent = '';
  if (!have) return;
  const latest = clerk && { revision: book.revision, audio: book.chapters.filter(c => c.audio).length, art: book.art.length, scenes: Object.values(book.scenes || {}).reduce((n, c) => n + c.ready, 0), flows: Object.keys(book.flows || {}).length };
  const result = await offline.check(user, book.id, latest).catch(() => null);
  if (current !== book || !result) return;
  if (!await viewerSaved().catch(() => false)) result.need.push('the page viewer');
  $('#download').textContent = result.need.length ? 'Update download' : 'Download again';
  $('#download').classList.toggle('primary', !!result.need.length);
  $('#offlinecheck').textContent = result.need.length ? `Offline check: missing ${result.need.join(', ')}.${clerk ? ' Tap Update download.' : ' Reconnect to update.'}`
    : `Offline check: ready. Saved here: text for ${result.chapters} chapters, audio for ${result.audio}${result.pages ? ', and the book pages' : ''}.`;
}
async function download(id, title, onProgress = () => {}) {
  await sync();
  await warmViewer().catch(() => {});
  try {
    await offline.save(user, id, {
      pdf: () => api(`books/${id}/pdf`, { blob: true }), art: i => api(`books/${id}/art/${i}`, { blob: true }), sceneList: i => api(`books/${id}/scenes/${i}`), scene: (i, n) => api(`books/${id}/scenes/${i}/${n}`, { blob: true }),
      book: () => api('books/' + id), chapter: i => api(`books/${id}/chapters/${i}`), audio: i => api(`books/${id}/chapters/${i}/audio`, { blob: true }),
    }, onProgress);
  } catch (e) {
    throw e.name === 'QuotaExceededError' ? new Error('This device is out of space for downloads.') : e;
  }
  downloaded.add(id); stale.delete(id); say(`"${title}" is downloaded. You can read it without a connection.`);
}
$('#download').onclick = run(async () => {
  const { id, title } = current, button = $('#download'); button.disabled = true;
  try {
    await download(id, title, f => { button.textContent = `Downloading ${Math.round(f * 100)}%`; });
    // Pick up anything that changed since the book was opened
    if (current.id === id) {
      const latest = await offline.book(user, id);
      if (offline.outdated(current, latest)) await read(id);
      else Object.assign(current, { chapters: latest.chapters, art: latest.art || [], scenes: latest.scenes || {} });
    }
  } finally { button.disabled = false; await drawDownload(); }
});
$('#undownload').onclick = run(async () => { await offline.remove(user, current.id); downloaded.delete(current.id); await drawDownload(); say('Download removed from this device.'); });

$('#sidemode').onchange = () => {
  const on = $('#sidemode').value === 'end';
  pref('sidenotes', on ? 'end' : 'off');
  $('#sidenotes').hidden = !on || !$('#sidetext').textContent;
};
$('#part').onchange = run(() => { showPart(Number($('#part').value)); return loadChapter(current.parts[Number($('#part').value)].idxs[0]); });
$('#chapter').onchange = run(() => loadChapter(Number($('#chapter').value)));
$('#next').onclick = run(() => loadChapter(chapterIdx + 1));
$('#back').onclick = run(() => { saveNote(); if (audioUrl) saveListen(); else settle(true); settle(); closeAsk(); setPeek(false); keepState(); stopAudio(); ready = false; show('list'); return open(tab); });
// The place is saved once scrolling comes to rest, so swiping past the text does not move it
let resting;
function settle(save) { clearTimeout(resting); if (resting && save) remember(); resting = null; }
addEventListener('scroll', () => {
  if ($('#reader').hidden || !player.paused) return;
  clearTimeout(resting); resting = setTimeout(() => { resting = null; remember(); }, 1200);
}, { passive: true });
addEventListener('pagehide', () => settle(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) settle(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden) keepState(); });
addEventListener('pagehide', () => { saveNote(); saveListen(); });
addEventListener('online', () => { if (clerk) { sync(); runQueue(); } else $('#reconnect').hidden = false; });
addEventListener('beforeunload', e => { if (making) e.preventDefault(); });
$('#reconnect').onclick = () => location.reload();
$('#search').oninput = draw; $('#kind').onchange = draw;
document.querySelectorAll('nav button').forEach(b => { b.onclick = run(() => { saveNote(); saveListen(); stopAudio(); ready = false; return open(b.dataset.tab); }); });

// ---- Install ----
let installer;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; $('#install').hidden = false; });
addEventListener('appinstalled', () => { $('#install').hidden = true; });
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (/iPhone|iPad/.test(navigator.userAgent) && !standalone) $('#install').hidden = false;
$('#install').onclick = run(async () => {
  if (!installer) return say('To install: tap the Share button in Safari, then "Add to Home Screen".');
  await installer.prompt(); installer = null; $('#install').hidden = true;
});
navigator.serviceWorker?.register('sw.js').catch(() => {});

// ---- Sign in ----
function script(src, key) {
  return new Promise((ok, fail) => {
    const s = el('script', { src, async: true, crossOrigin: 'anonymous', onload: ok, onerror: () => fail(noConnection()) });
    if (key) s.dataset.clerkPublishableKey = key;
    setTimeout(() => fail(noConnection()), 15000); document.head.append(s);
  });
}
async function signIn() {
  let config;
  try { config = await (await fetch('/api/config')).json(); } catch { throw noConnection(); }
  if (!config.clerkKey) throw new Error('Sign-in is not set up yet: add the Clerk publishable key.');
  const host = atob(config.clerkKey.split('_')[2]).replace(/\$$/, '');
  await script(`https://${host}/npm/@clerk/ui@1/dist/ui.browser.js`);
  await script(`https://${host}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, config.clerkKey);
  try { await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } }); } catch (e) { throw navigator.onLine ? e : noConnection(); }
  return window.Clerk;
}
run(async () => {
  let c;
  try { c = await signIn(); }
  catch (e) {
    // No connection: the person who last signed in here can read their downloads
    const last = pref('lastUser');
    if (!e.offline || !last || !(await offline.books(last)).length) throw e;
    user = last; outbox.setUser(user); $('#app').hidden = false;
    document.querySelectorAll('nav button').forEach(b => { b.hidden = b.dataset.tab !== 'mine'; });
    return open('mine');
  }
  say('');
  if (!c.isSignedIn) { pref('lastUser', null); return c.mountSignIn($('#signin')); }
  clerk = c; user = clerk.user.id; outbox.setUser(user); pref('lastUser', user);
  clerk.mountUserButton($('#user')); $('#app').hidden = false;
  // Signing out removes downloads from this device
  clerk.addListener(({ session }) => { if (session === null && navigator.onLine) { pref('lastUser', null); offline.clearAll().finally(() => location.reload()); } });
  await open('mine');
  runQueue(); // carry on with any audio this device had not finished
})();
