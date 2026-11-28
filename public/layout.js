// Pure functions: split a recognised page into main text and side notes.
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const PAGE_LABEL = /^[\W\d]*(?:(?:[ivxl]+|\d+)[\W_]+)?(?:[A-Z][A-Z' ]{2,30})?(?:[\W_]+(?:[ivxlau]+|\d+))?[\W\d]*$/;

/** lines: [{text, x0, x1, y0, y1, conf}] in reading order. */
export function splitPage(lines, width, height) {
  const good = lines.map(l => ({ ...l, text: l.text.trim() }))
    .filter(l => l.text && l.conf >= 40 && !(l.text.length <= 3 && l.conf < 80) && /[\p{L}\p{N}]/u.test(l.text));
  // Short running headers, footers and page numbers at the very top or bottom
  const body = good.filter(l => {
    const edge = l.y1 < height * 0.09 || l.y0 > height * 0.88;
    return !(edge && l.x1 - l.x0 < width * 0.35 && PAGE_LABEL.test(l.text));
  });
  const wide = body.filter(l => l.x1 - l.x0 > width * 0.42);
  let main = body, side = [];
  if (wide.length >= 3) {
    const left = median(wide.map(l => l.x0)), right = median(wide.map(l => l.x1)), slack = width * 0.02;
    const outside = l => l.x1 <= left + slack || l.x0 >= right - slack;
    main = body.filter(l => !outside(l));
    // Margin page numbers such as "18 LAW 3" are not side notes
    side = body.filter(l => outside(l) && !((l.y1 < height * 0.15 || l.y0 > height * 0.85) && /\d/.test(l.text) && PAGE_LABEL.test(l.text)));
  }
  return { all: good.map(l => l.text), main: main.map(l => l.text), side: side.map(l => l.text) };
}
