const ROOT = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';
export const PDF_OPTIONS = { isEvalSupported: false, standardFontDataUrl: ROOT + 'standard_fonts/', cMapUrl: ROOT + 'cmaps/', cMapPacked: true };
export const VIEWER_FILES = [ROOT + 'build/pdf.min.mjs', ROOT + 'build/pdf.worker.min.mjs'];
export async function library() {
  const lib = await import(VIEWER_FILES[0]);
  lib.GlobalWorkerOptions.workerSrc = VIEWER_FILES[1];
  return lib;
}

/** The caller must call close() when finished with the document. */
export async function readPdf(file, onProgress) {
  const lib = await library();
  // Read the file once: phones can run out of memory holding several copies.
  let buffer = await file.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(b => b.toString(16).padStart(2, '0')).join('');
  const task = lib.getDocument({ data: new Uint8Array(buffer), ...PDF_OPTIONS });
  buffer = null;
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const { items } = await page.getTextContent();
    page.cleanup();
    const lines = []; let line = '';
    for (const it of items) {
      line += it.str;
      if (it.hasEOL) { if (line.trim()) lines.push(line.trim()); line = ''; }
    }
    if (line.trim()) lines.push(line.trim());
    pages.push(lines);
    onProgress(i / doc.numPages);
  }
  let outline = [], deep = [];
  const page = async o => {
    try {
      const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest;
      return dest ? await doc.getPageIndex(dest[0]) : -1;
    } catch { return -1; /* broken bookmark */ }
  };
  // Top-level bookmarks are the chapters of an ordinary book. The innermost ones (a Bible's "Genesis 1")
  // are kept apart, for a book made of books.
  const leaves = async list => { for (const o of list) { if (o.items?.length) await leaves(o.items); else { const p = await page(o); if (p >= 0) deep.push({ title: o.title, page: p }); } } };
  const top = (await doc.getOutline()) || [];
  for (const o of top) { const p = await page(o); if (p >= 0) outline.push({ title: o.title, page: p }); }
  await leaves(top);
  const meta = await doc.getMetadata().catch(() => ({}));
  return { doc, close: () => task.destroy(), pages, hash, outline, deep, title: meta.info?.Title, author: meta.info?.Author };
}
