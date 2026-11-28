const V = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';

export async function readPdf(file, onProgress) {
  const lib = await import(V + 'pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = V + 'pdf.worker.min.mjs';
  const doc = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent();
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
  return { pages, outline, title: meta.info?.Title, author: meta.info?.Author };
}
