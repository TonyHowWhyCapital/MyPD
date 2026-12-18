import { renderPdfParts, escapeHtml, PDF_MARGIN } from './html';
import { pageNumberParts } from './layout';
import { readPdf, mergePdfs, stampPdf } from './pdf_file';

const MM = 72 / 25.4;
// The header and the page numbers are printed as strips of their own, one to a page, and
// laid over the pages of the report afterwards: the browser has no running header.
// A strip is lower than the page it is printed on, so that it never runs over to a second one.
const STRIP = { width: 297 - PDF_MARGIN.side * 2, height: 8, page: 10, footer: 100 };
const FONT = '-apple-system,"Segoe UI","Microsoft YaHei",sans-serif';

const stripsCss = `@page{size:${STRIP.width}mm ${STRIP.page}mm;margin:0}html,body{margin:0;padding:0}
div{height:${STRIP.height}mm;box-sizing:border-box;overflow:hidden;white-space:nowrap;font:9pt/${STRIP.height - 1}mm ${FONT};color:#666}
div+div{break-before:page;page-break-before:always}
div.h{display:flex;justify-content:space-between;border-bottom:.75pt solid #999}
div.f{width:${STRIP.footer}mm;text-align:center}`;

const headerWidth = landscape => (landscape ? 297 : 210) - PDF_MARGIN.side * 2;

// One strip to a page: the header for upright paper, the header for paper on its side,
// then the page number of every numbered page.
export const stripsHtml = (doc, total) => {
  const layout = doc.layout || {};
  const right = layout.organization || doc.generatedTime.slice(0, 10);
  const header = landscape => `<div class="h" style="width:${headerWidth(landscape)}mm"><span>${escapeHtml(doc.title)}</span><span>${escapeHtml(right)}</span></div>`;
  const parts = pageNumberParts(layout.pageNumber, doc.lang);
  const number = n => `<div class="f">${escapeHtml(parts.map(p => ({ '{page}': n, '{total}': total }[p] || p)).join(''))}</div>`;
  const strips = [
    ...(layout.header ? [header(false), header(true)] : []),
    ...(parts.length ? Array.from({ length: total }, (v, i) => number(i + 1)) : []),
  ];
  return strips.length ? `<!DOCTYPE html>
<html lang="${doc.lang || 'zh'}"><head><meta charset="utf-8"><style>${stripsCss}</style></head>
<body>${strips.join('\n')}</body></html>` : '';
};

// Where the strips go on every page of the report, `boxes` being the pages' sizes. The
// first `skip` pages, the cover, carry none.
export const stripPlacements = (boxes, doc, skip) => {
  const layout = doc.layout || {};
  const numbered = pageNumberParts(layout.pageNumber, doc.lang).length > 0;
  const headers = layout.header ? 2 : 0;
  return boxes.map(([, , width, height], index) => {
    if (index < skip) return [];
    const landscape = width > height;
    return [
      ...(layout.header ? [{
        page: landscape ? 1 : 0,
        x: PDF_MARGIN.side * MM,
        y: height - (PDF_MARGIN.top - 4) * MM,
        width: headerWidth(landscape) * MM,
        height: STRIP.height * MM,
      }] : []),
      ...(numbered ? [{
        page: headers + index - skip,
        x: (width - STRIP.footer * MM) / 2,
        y: (PDF_MARGIN.bottom - STRIP.height - 4) * MM,
        width: STRIP.footer * MM,
        height: STRIP.height * MM,
      }] : []),
    ];
  });
};

const ROUNDS = 3;

// `print(html)` resolves to the bytes of the page printed to a PDF. The parts of the report
// are printed once to learn on which page every chapter starts, and the part with the
// table of contents again with those numbers in it, until they stay the same.
export const renderPdf = async (doc, print) => {
  const wanted = !!(doc.layout && doc.layout.tocPages) && doc.blocks.some(b => b.type === 'toc');
  const owns = part => (name) => {
    const n = Number((/^h-(\d+)$/.exec(name) || [])[1]);
    return n > part.from && n <= part.to;
  };
  const printAll = (parts, held = []) => parts.reduce((done, part, i) => done.then(async list => [
    ...list, held[i] && !part.toc ? held[i] : await print(part.html),
  ]), Promise.resolve([]));
  let parts = renderPdfParts(doc, () => '');
  let prints = await printAll(parts);
  const coverPages = () => (doc.cover ? readPdf(prints[0]).pages.length : 0);
  // The page every heading is on, counted from the first page behind the cover.
  const numbers = () => {
    let offset = -coverPages();
    return parts.reduce((out, part, i) => {
      const pdf = readPdf(prints[i]);
      const found = pdf.destinations();
      const mine = Object.keys(found).filter(owns(part))
        .reduce((all, name) => ({ ...all, [name]: offset + found[name] + 1 }), out);
      offset += pdf.pages.length;
      return mine;
    }, {});
  };
  let last = '';
  for (let round = 0; wanted && round < ROUNDS; round += 1) {
    const found = numbers();
    if (JSON.stringify(found) === last) break;
    last = JSON.stringify(found);
    parts = renderPdfParts(doc, i => String(found[`h-${i + 1}`] || ''));
    // eslint-disable-next-line no-await-in-loop
    prints = await printAll(parts, prints);
  }
  const merged = mergePdfs(parts.map((part, i) => ({ bytes: prints[i], keeps: owns(part) })), doc.title);
  const pdf = readPdf(merged);
  const skip = coverPages();
  const strips = stripsHtml(doc, pdf.pages.length - skip);
  if (!strips) return merged;
  return stampPdf(merged, await print(strips), stripPlacements(pdf.pages.map(pdf.boxOf), doc, skip));
};
