const V = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';

/** The caller must call close() when finished with the document. */
export async function readPdf(file, onProgress) {
  const lib = await import(V + 'pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = V + 'pdf.worker.min.mjs';
  // Read the file once: phones can run out of memory holding several copies.
  let buffer = await file.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(b => b.toString(16).padStart(2, '0')).join('');
  const task = lib.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false });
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
  let outline = [];
  for (const o of (await doc.getOutline()) || []) {
    try {
      const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest;
      if (dest) outline.push({ title: o.title, page: await doc.getPageIndex(dest[0]) });
    } catch { /* broken bookmark */ }
  }
  const meta = await doc.getMetadata().catch(() => ({}));
  return { doc, close: () => task.destroy(), pages, hash, outline, title: meta.info?.Title, author: meta.info?.Author };
}
