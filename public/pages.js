// Shows the PDF's own pages, so pictures, charts and tables appear exactly as printed.
import { library, PDF_OPTIONS, VIEWER_FILES } from './pdf.js';

export async function openPages(blob) {
  const lib = await library();
  const task = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), ...PDF_OPTIONS });
  const doc = await task.promise;
  const pictures = [lib.OPS.paintImageXObject, lib.OPS.paintInlineImageXObject];
  let drawing = Promise.resolve(), latest = 0;
  return {
    count: doc.numPages,
    close: () => task.destroy(),
    /** Draws page n (from 1). Only the newest request is shown. */
    draw(n, canvas, width) {
      const mine = ++latest;
      return drawing = drawing.catch(() => {}).then(async () => {
        if (mine !== latest) return;
        const page = await doc.getPage(n);
        const scale = Math.min(2400, width * Math.min(3, devicePixelRatio || 1) * 1.5) / page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale });
        canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        page.cleanup();
      });
    },
    async text(n) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      page.cleanup();
      return items.map(it => it.str + (it.hasEOL ? '\n' : '')).join('');
    },
    /** True when the page holds a picture big enough to matter (not a logo or bullet). */
    async hasPicture(n) {
      const page = await doc.getPage(n);
      const { fnArray, argsArray } = await page.getOperatorList();
      page.cleanup();
      return fnArray.some((f, i) => {
        if (!pictures.includes(f)) return false;
        const [first, w = first?.width, h = first?.height] = argsArray[i];
        return w >= 200 && h >= 150;
      });
    },
  };
}
/** Saves the PDF viewer itself, so downloaded pages also open without a connection. */
export async function warmViewer() {
  if (!globalThis.caches) return;
  await (await caches.open('library-v1')).addAll(VIEWER_FILES);
}
export async function viewerSaved() {
  if (!globalThis.caches) return true;
  return (await Promise.all(VIEWER_FILES.map(f => caches.match(f)))).every(Boolean);
}
