// Lets the app open without a connection. Pages and code: newest first. Versioned libraries: saved copy first.
const CACHE = 'library-v1';
const SHELL = ['/', 'theme.css', 'style.css', 'app.js', 'pdf.js', 'chapters.js', 'parts.js', 'contents.js', 'layout.js', 'ocr.js', 'audio.js', 'speech.js', 'readaloud.js', 'store.js', 'offline.js', 'outbox.js', 'course.js', 'questions.js', 'review.js','dialogue.js', 'quote.js', 'percent.js', 'search.js', 'timing.js', 'pages.js', 'follow.js', 'stall.js', 'tts-worker.js', 'voice-files.js', 'manifest.webmanifest', 'icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('library-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
// Saving a copy must never delay or break the download itself
function keep(event, response) {
  if (response.status === 200) {
    const copy = response.clone();
    event.waitUntil(caches.open(CACHE).then(c => c.put(event.request, copy)).catch(() => {}));
  }
  return response;
}
self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET') return;
  if (url.origin === location.origin) {
    if (url.pathname.startsWith('/api/')) return; // never cache private data here
    if (url.pathname.startsWith('/hf/')) return; // the voice library keeps its own copy of these large files
    e.respondWith(fetch(request).then(r => keep(e, r)).catch(async () =>
      await caches.match(request, { ignoreSearch: true }) || (request.mode === 'navigate' && await caches.match('/')) || Response.error()));
  } else if (['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) {
    e.respondWith(caches.match(request).then(hit => hit || fetch(request).then(r => keep(e, r))));
  }
});
