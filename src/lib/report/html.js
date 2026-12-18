import { labelOf } from './labels';
import { columnPercents } from './sections';
import { cssText } from './style';

export const escapeHtml = v => String(v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const CSS = `body{font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;max-width:1100px;margin:24px auto;padding:0 16px;color:#222;line-height:1.5}
h1.title{border-bottom:2px solid #444;padding-bottom:8px}
.meta{color:#777;font-size:13px}
table{border-collapse:collapse;width:100%;margin:8px 0 20px;font-size:14px}
th,td{border:1px solid #bbb;padding:4px 8px;text-align:left;vertical-align:top;white-space:pre-wrap}
th{background:#f0f2f5;text-align:center}
td.center{text-align:center}td.right{text-align:right}
table.sized{table-layout:fixed}table.sized th,table.sized td{word-break:break-all}
nav.toc ul{list-style:none;padding-left:0}
section.cover{position:relative;width:210mm;height:296mm;margin:0 auto 24px;overflow:hidden;page-break-after:always;box-shadow:0 0 0 1px #ddd}
section.cover.landscape{width:297mm;height:209mm}
section.cover{background-size:cover;background-position:center;-webkit-print-color-adjust:exact}
section.cover>*{position:absolute;margin:0}
section.cover>div{text-align:center;white-space:pre-wrap;line-height:1.3}
@media print{section.cover{margin:0;box-shadow:none}}
@media print{body{max-width:none;margin:0}thead{display:table-header-group}tr{page-break-inside:avoid}h2,h3,h4,h5,h6{page-break-after:avoid}}
div.page{break-before:page;page-break-before:always}div.page.landscape{page:landscape}div.page.portrait{page:portrait}
@page landscape{size:A4 landscape}@page portrait{size:A4 portrait}
nav.toc li.l2{margin-left:16px}nav.toc li.l3{margin-left:32px}nav.toc li.l4{margin-left:48px}`;

// Placed the way the cover designer shows it, in percent of an A4 page.
export const coverStyle = (part) => {
  const half = Math.min(part.x, 100 - part.x);
  return {
    left: `${part.x - half}%`,
    width: `${half * 2}%`,
    top: `${part.y}%`,
    fontSize: `${part.size}pt`,
    fontWeight: part.bold ? 'bold' : 'normal',
    color: part.color || '#222222',
  };
};
export const logoStyle = part => ({ left: `${part.x - part.size / 2}%`, top: `${part.y}%`, width: `${part.size}%` });

const inline = style => Object.keys(style)
  .map(k => `${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}:${style[k]}`).join(';');

const coverHtml = (doc) => {
  const { background, logo, texts } = doc.cover;
  const landscape = doc.layout && doc.layout.landscape ? ' landscape' : '';
  const bg = background ? ` style="background-image:url(${background.data})"` : '';
  const img = logo ? `<img alt="" src="${logo.data}" style="${inline(logoStyle(logo))}">` : '';
  const parts = texts.map(t => `<div data-part="${t.key}" style="${inline(coverStyle(t))}">${escapeHtml(t.text)}</div>`);
  return `<section class="cover${landscape}"${bg}>${img}${parts.join('')}</section>`;
};

const blocksHtml = (doc, blocks, { first = 0, named = true, pageOf } = {}) => {
  const lang = doc.lang || 'zh';
  const headings = doc.blocks.filter(b => b.type === 'heading');
  let counter = first;
  let inPages = false;
  let turn = '';
  return blocks.map((b) => {
    if (b.type === 'page') {
      // Everything up to the next break is one run of pages, and it stays turned the way
      // the last turn left the paper.
      if (named && typeof b.landscape === 'boolean') turn = b.landscape ? ' landscape' : ' portrait';
      const open = `${inPages ? '</div>' : ''}<div class="page${turn}">`;
      inPages = true;
      return open;
    }
    if (b.type === 'heading') {
      const level = Math.min(b.level + 1, 6);
      counter += 1;
      return `<h${level} id="h-${counter}">${escapeHtml(b.text)}</h${level}>`;
    }
    if (b.type === 'paragraph') return `<p>${escapeHtml(b.text).replace(/\r?\n/g, '<br>')}</p>`;
    if (b.type === 'toc') {
      const numbered = pageOf && doc.layout && doc.layout.tocPages;
      const items = headings.map((h, i) => `<li class="l${h.level}"><a href="#h-${i + 1}">${escapeHtml(h.text)}</a>${numbered ? `<i></i><span>${escapeHtml(pageOf(i))}</span>` : ''}</li>`);
      return `<nav class="toc"><strong>${escapeHtml(labelOf('contents', lang))}</strong><ul>${items.join('')}</ul></nav>`;
    }
    if (b.type === 'table') {
      const headCss = i => [(b.headAligns || [])[i] && b.headAligns[i] !== 'center' ? `text-align:${b.headAligns[i]}` : '',
        cssText((b.headStyles || [])[i])].filter(Boolean).join(';');
      const head = b.headers.map((h, i) => `<th${headCss(i) ? ` style="${headCss(i)}"` : ''}>${escapeHtml(h)}</th>`).join('');
      const aligns = b.aligns || [];
      const styles = (b.styles || []).map(cssText);
      const td = i => `<td${aligns[i] && aligns[i] !== 'left' ? ` class="${aligns[i]}"` : ''}${styles[i] ? ` style="${styles[i]}"` : ''}>`;
      const rows = b.rows.map(r => `<tr>${r.map((c, i) => `${td(i)}${escapeHtml(c)}</td>`).join('')}</tr>`).join('');
      const percents = columnPercents(b.widths, b.headers.length);
      const cols = percents
        ? `<colgroup>${percents.map(p => `<col style="width:${p}%">`).join('')}</colgroup>` : '';
      return `<table${percents ? ' class="sized"' : ''}>${cols}<thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    return '';
  }).concat(inPages ? '</div>' : []).join('\n');
};

const titleHtml = doc => `<h1 class="title">${escapeHtml(doc.title)}</h1>
<p class="meta">${escapeHtml(labelOf('generatedTime', doc.lang || 'zh'))}: ${escapeHtml(doc.generatedTime)}</p>`;

const documentHtml = (doc, style, body) => `<!DOCTYPE html>
<html lang="${doc.lang || 'zh'}"><head><meta charset="utf-8"><title>${escapeHtml(doc.title)}</title><style>${style}</style></head>
<body>${body}</body></html>`;

export const renderHtml = (doc) => {
  const cover = doc.cover && coverHtml(doc);
  // Word lays the report out on A4 too, and the cover is drawn to that size.
  const page = `@page{size:A4${doc.layout && doc.layout.landscape ? ' landscape' : ''}}${cover ? '@page:first{margin:0}' : ''}`;
  return documentHtml(doc, `${CSS}${page}`, `${cover || titleHtml(doc)}
${blocksHtml(doc, doc.blocks)}
`);
};

// The margins of a page of the PDF, in mm: room for the header and the page number.
export const PDF_MARGIN = { top: 20, side: 15, bottom: 18 };
const paper = landscape => `size:A4 ${landscape ? 'landscape' : 'portrait'}`;
const PDF_CSS = `body{max-width:none;margin:0;padding:0}h1.title{margin-top:0}
nav.toc a{color:inherit;text-decoration:none}nav.toc li{display:flex;align-items:baseline;page-break-inside:avoid}
nav.toc li i{flex:1;margin:0 4px;border-bottom:1px dotted #999}
section.cover{margin:0;box-shadow:none;page-break-after:auto}`;

// The report as the pages a PDF is printed from. The browser lays a whole page out for
// one size of paper, so the cover and every run of pages that lies the same way are pages
// of their own: [{ html, cover, toc, from, to }], `from`..`to` being the headings a part
// holds. `pageOf(index)` is the page number to print behind the entry of the contents for
// heading `index`, '' while it is not known.
export const renderPdfParts = (doc, pageOf) => {
  const landscape = !!(doc.layout && doc.layout.landscape);
  const runs = [{ landscape, blocks: [], from: 0 }];
  let seen = 0;
  doc.blocks.forEach((b) => {
    const run = runs[runs.length - 1];
    const led = run.blocks.length > 0 || (runs.length === 1 && !doc.cover);
    if (b.type === 'page' && typeof b.landscape === 'boolean' && b.landscape !== run.landscape) {
      runs.push({ landscape: b.landscape, blocks: [], from: seen });
    } else if (b.type !== 'page' || led) {
      // A run starts on a new page as it is.
      if (b.type === 'heading') seen += 1;
      run.blocks.push(b);
    }
  });
  const total = seen;
  const parts = runs.filter((run, i) => run.blocks.length > 0 || (i === 0 && !doc.cover)).map((run, i) => {
    const to = run.from + run.blocks.filter(b => b.type === 'heading').length;
    const toc = run.blocks.some(b => b.type === 'toc');
    // The browser prints a link only when what it points to is on the page, and tells
    // where a heading lies only when a link points to it. So the headings of the other
    // parts stand in behind the contents, giving way when the parts are joined, and every
    // other part links to its own headings out of sight.
    const all = Array.from({ length: total }, (v, n) => n);
    const stubs = toc
      ? all.filter(n => n < run.from || n >= to).map(n => `<a id="h-${n + 1}"></a>`).join('')
      : all.filter(n => n >= run.from && n < to).map(n => `<a href="#h-${n + 1}"></a>`).join('');
    const style = `${CSS}@page{${paper(run.landscape)};margin:${PDF_MARGIN.top}mm ${PDF_MARGIN.side}mm ${PDF_MARGIN.bottom}mm}${PDF_CSS}`;
    return {
      html: documentHtml(doc, style, `${i === 0 && !doc.cover ? `${titleHtml(doc)}\n` : ''}${blocksHtml(doc, run.blocks, { first: run.from, named: false, pageOf })}
${stubs ? `<div style="height:0;overflow:hidden">${stubs}</div>` : ''}`),
      cover: false,
      toc,
      from: run.from,
      to,
    };
  });
  return doc.cover ? [{
    html: documentHtml(doc, `${CSS}@page{${paper(landscape)};margin:0}${PDF_CSS}`, coverHtml(doc)),
    cover: true,
    toc: false,
    from: 0,
    to: 0,
  }, ...parts] : parts;
};
