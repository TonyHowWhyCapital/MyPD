import { renderReportPdf } from '../src/lib/report';
import { renderHtml, renderPdfParts } from '../src/lib/report/html';
import { readPdf, mergePdfs, stampPdf } from '../src/lib/report/pdf_file';

// A PDF the way the browser prints one: plain objects behind a cross-reference table.
const pdfOf = (boxes, dests = {}) => {
  const bodies = [
    `<</Type /Catalog /Pages 2 0 R /Dests <<${Object.keys(dests).map(n => `/${n} [${3 + dests[n] * 2} 0 R /XYZ 0 700 0]`).join(' ')}>>>>`,
    `<</Type /Pages /Count ${boxes.length} /Kids [${boxes.map((b, i) => `${3 + i * 2} 0 R`).join(' ')}]>>`,
    ...boxes.flatMap((box, i) => [
      `<</Type /Page /Parent 2 0 R /MediaBox [0 0 ${box[0]} ${box[1]}] /Resources <</Font <</F1 99 0 R>>>> /Contents ${4 + i * 2} 0 R>>`,
      `<</Filter /FlateDecode /Length 5>>\nstream\npage${i}\nendstream`,
    ]),
  ];
  let out = '%PDF-1.4\n';
  const offsets = bodies.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${bodies.length + 1} /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(out, 'latin1'));
};
const A4 = [595, 842];
const TURNED = [842, 595];

// Prints the way the browser does, as far as the report relies on it: a page for every
// break, paper as the page asks for, and the place of every heading a link points to.
const printer = calls => async (html) => {
  calls.push(html);
  if (html.includes('class="f"') || html.includes('class="h"')) {
    return pdfOf((html.match(/<div class/g) || []).map(() => [757, 28]));
  }
  const pages = html.slice(html.indexOf('<body>')).split('<div class="page">');
  const linked = (html.match(/href="#h-\d+"/g) || []).map(h => h.slice(7, -1));
  const dests = {};
  pages.forEach((page, i) => (page.match(/ id="h-\d+"/g) || []).map(h => h.slice(5, -1))
    .filter(name => linked.includes(name)).forEach((name) => {
      dests[name] = i;
    }));
  return pdfOf(pages.map(() => (html.includes('@page{size:A4 landscape') ? TURNED : A4)), dests);
};

const heading = text => ({ type: 'heading', level: 1, text });
const docOf = (layout = {}, cover = null) => ({
  title: 'Model <1>',
  generatedTime: '2026-12-18 10:00:00',
  lang: 'en',
  layout: { header: true, pageNumber: 'slash', tocPages: true, ...layout },
  cover,
  blocks: [
    { type: 'toc' },
    heading('One'),
    { type: 'paragraph', text: 'first' },
    { type: 'page', landscape: true },
    heading('Two'),
    { type: 'page' },
    heading('Three'),
    { type: 'page', landscape: false },
    heading('Four'),
  ],
});
const COVER = { background: null, logo: null, texts: [{ key: 'title', text: 'Model', x: 50, y: 30, size: 28 }] };
const textOf = bytes => Buffer.from(bytes).toString('latin1');

describe('a PDF as the browser prints it', () => {
  test('is read as its pages, their sizes and its named destinations', () => {
    const pdf = readPdf(pdfOf([A4, TURNED, A4], { 'h-1': 0, 'h-2': 2 }));
    expect(pdf.pages).toEqual([3, 5, 7]);
    expect(pdf.pages.map(pdf.boxOf)).toEqual([[0, 0, ...A4], [0, 0, ...TURNED], [0, 0, ...A4]]);
    expect(pdf.destinations()).toEqual({ 'h-1': 0, 'h-2': 2 });
  });

  test('anything else is refused', () => {
    expect(() => readPdf(Buffer.from('not a pdf'))).toThrow('Unsupported PDF');
  });

  test('files are joined in order, each keeping the destinations it owns', () => {
    const merged = readPdf(mergePdfs([
      { bytes: pdfOf([A4], { 'h-1': 0, 'h-2': 0 }), keeps: name => name === 'h-1' },
      { bytes: pdfOf([TURNED, TURNED], { 'h-2': 1 }), keeps: () => true },
    ], '模型'));
    expect(merged.pages.map(merged.boxOf)).toEqual([[0, 0, ...A4], [0, 0, ...TURNED], [0, 0, ...TURNED]]);
    expect(merged.destinations()).toEqual({ 'h-1': 0, 'h-2': 2 });
    // Every page still finds its own content.
    expect(merged.pages.map(num => merged.object(Number(/\/Contents (\d+) 0 R/.exec(merged.object(num).dict)[1])).data))
      .toEqual(['page0', 'page0', 'page1']);
    expect(merged.text).toContain('/Title <FEFF6A21578B>');
  });

  test('pages of another file are laid over the pages they are placed on', () => {
    const base = pdfOf([A4, A4]);
    const stamped = readPdf(stampPdf(base, pdfOf([[757, 28]]), [[], [{ page: 0, x: 42, y: 796, width: 510, height: 22 }]]));
    expect(stamped.pages).toHaveLength(2);
    expect(stamped.object(stamped.pages[0]).dict).toBe(readPdf(base).object(3).dict);
    const { dict } = stamped.object(stamped.pages[1]);
    const [, name, form] = /\/XObject <<\s*(\/MyPD\d+) (\d+) 0 R>>/.exec(dict);
    expect(dict).toContain('/Font <</F1 99 0 R>>');
    expect(stamped.object(Number(form)).dict).toContain('/Subtype /Form /BBox [0 6 510 28]');
    expect(stamped.object(Number(form)).data).toBe('page0');
    const [, before, original, after] = /\/Contents \[(\d+) 0 R (\d+) 0 R (\d+) 0 R\]/.exec(dict);
    expect(stamped.object(Number(before)).data).toBe('q');
    expect(original).toBe('6');
    expect(stamped.object(Number(after)).data).toBe(`Q\nq 1 0 0 1 42.00 790.00 cm ${name} Do Q`);
  });

  test('nothing to place leaves the file as it is', () => {
    const base = pdfOf([A4]);
    expect(textOf(stampPdf(base, pdfOf([[757, 28]]), [[]]))).toBe(textOf(base));
  });
});

describe('the report as pages to print', () => {
  test('every run of pages lying the same way is a page of its own', () => {
    const parts = renderPdfParts(docOf(), () => '');
    expect(parts.map(p => [p.from, p.to, p.toc, p.cover])).toEqual([
      [0, 1, true, false], [1, 3, false, false], [3, 4, false, false],
    ]);
    expect(parts.map(p => /@page\{size:A4 (\w+);margin:20mm 15mm 18mm\}/.exec(p.html)[1]))
      .toEqual(['portrait', 'landscape', 'portrait']);
    // The turn itself is the start of the part, a plain break stays a break in it.
    expect(parts[1].html).toContain('<body><h2 id="h-2">Two</h2>\n<div class="page">\n<h2 id="h-3">Three</h2>');
    expect(parts[0].html).toContain('<h1 class="title">Model &lt;1&gt;</h1>');
    expect(parts[1].html).not.toContain('class="title"');
  });

  test('the contents link to headings of other parts, which link to themselves', () => {
    const [first, second] = renderPdfParts(docOf(), () => '');
    expect(first.html).toContain('<a id="h-2"></a><a id="h-3"></a><a id="h-4"></a>');
    expect(first.html).not.toContain('<a id="h-1"></a>');
    expect(second.html).toContain('<a href="#h-2"></a><a href="#h-3"></a>');
  });

  test('page numbers stand behind the entries of the contents when asked for', () => {
    const numbered = renderPdfParts(docOf(), i => `p${i}`)[0].html;
    expect(numbered).toContain('<a href="#h-3">Three</a><i></i><span>p2</span>');
    expect(renderPdfParts(docOf({ tocPages: false }), i => `p${i}`)[0].html).not.toContain('<span>p2</span>');
  });

  test('the cover is a page without margins of its own', () => {
    const parts = renderPdfParts(docOf({ landscape: true }, COVER), () => '');
    expect(parts.map(p => p.cover)).toEqual([true, false, false]);
    expect(parts[0].html).toContain('@page{size:A4 landscape;margin:0}');
    expect(parts[0].html).toContain('<section class="cover landscape">');
    expect(parts[1].html).not.toContain('<section');
    expect(parts[1].html).not.toContain('class="title"');
  });

  test('the web page is not touched by any of this', () => {
    const html = renderHtml(docOf());
    expect(html).toContain('<li class="l1"><a href="#h-1">One</a></li>');
    expect(html).toContain('<div class="page landscape">');
    expect(html).not.toContain('margin:20mm');
  });
});

describe('the report as a PDF', () => {
  test('carries the page of every chapter in its contents, and header and page number on every page', async () => {
    const calls = [];
    const { data, extension, mime } = await renderReportPdf(docOf(), printer(calls));
    expect([extension, mime]).toEqual(['pdf', 'application/pdf']);
    // Three parts, the one with the contents once more with its numbers, then the strips.
    expect(calls).toHaveLength(5);
    expect(calls[3]).toContain('<a href="#h-1">One</a><i></i><span>1</span>');
    expect(calls[3]).toContain('<a href="#h-2">Two</a><i></i><span>2</span>');
    expect(calls[3]).toContain('<a href="#h-3">Three</a><i></i><span>3</span>');
    expect(calls[3]).toContain('<a href="#h-4">Four</a><i></i><span>4</span>');
    expect(calls[4]).toContain('<span>Model &lt;1&gt;</span><span>2026-12-18</span>');
    expect(calls[4]).toContain('<div class="f">4 / 4</div>');
    const pdf = readPdf(data);
    expect(pdf.pages.map(pdf.boxOf).map(b => b[2])).toEqual([595, 842, 842, 595]);
    expect(pdf.destinations()).toEqual({ 'h-1': 0, 'h-2': 1, 'h-3': 2, 'h-4': 3 });
    pdf.pages.forEach(num => expect(pdf.object(num).dict.match(/\/MyPD\d+ /g)).toHaveLength(2));
  });

  test('the cover is not counted and carries nothing', async () => {
    const calls = [];
    const { data } = await renderReportPdf(docOf({ organization: 'ACME' }, COVER), printer(calls));
    expect(calls[calls.length - 2]).toContain('<a href="#h-4">Four</a><i></i><span>4</span>');
    expect(calls[calls.length - 1]).toContain('<span>ACME</span>');
    expect(calls[calls.length - 1]).not.toContain('5 / ');
    const pdf = readPdf(data);
    expect(pdf.pages).toHaveLength(5);
    expect(pdf.object(pdf.pages[0]).dict).not.toContain('/MyPD');
    expect(pdf.destinations()['h-1']).toBe(1);
  });

  test('without header and page numbers nothing is laid over the pages', async () => {
    const calls = [];
    const { data } = await renderReportPdf(docOf({ header: false, pageNumber: 'none', tocPages: false }), printer(calls));
    expect(calls).toHaveLength(3);
    expect(textOf(data)).not.toContain('/MyPD');
  });

  test('a printer that fails fails the report', async () => {
    await expect(renderReportPdf(docOf(), () => Promise.reject(new Error('no printer')))).rejects.toThrow('no printer');
  });
});
