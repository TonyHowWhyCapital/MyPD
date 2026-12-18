import {
  buildReport, renderReport, getDefaultReportTemplates, setLayout, pageOf, setPage, sameTemplate,
  exportReportTemplates, importReportTemplates, saveReportTemplate, removeReportTemplate, getReportTemplates,
} from '../src/lib/report';
import { buildDocumentXml, buildFooterXml, renderDocx } from '../src/lib/report/docx';

const NOW = '2026-12-18T08:00:00';
const table = n => ({
  id: `e${n}`, defKey: `t${n}`, defName: `Table ${n}`, fields: [{ id: `f${n}`, defKey: 'id', defName: 'Id' }],
});
const model = { name: 'Shop', entities: [table(1), table(2), table(3)] };
const [documentTpl] = getDefaultReportTemplates('en');
const paged = (tpl, type, change) => ({
  ...tpl, sections: tpl.sections.map(s => (s.type === type ? setPage(s, change) : s)),
});
const build = (tpl, models = [model]) => buildReport(tpl, models, { now: NOW, lang: 'en' });
const kinds = doc => doc.blocks.map(b => (b.type === 'page' ? `page${b.landscape === undefined ? '' : `:${b.landscape}`}` : b.text || b.type));
const PORTRAIT = '<w:pgSz w:w="11906" w:h="16838"/>';
const LANDSCAPE = '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>';
const BREAK = '<w:pageBreakBefore/>';

describe('page settings of a section', () => {
  test('a section follows the document until told otherwise, and stores only what differs', () => {
    const [section] = documentTpl.sections;
    expect(pageOf(section)).toEqual({ break: false, tableBreak: false, orientation: '' });
    const set = setPage(section, { break: true, orientation: 'landscape' });
    expect(set.page).toEqual({ break: true, orientation: 'landscape' });
    expect(setPage(set, { break: false, orientation: 'follow' })).not.toHaveProperty('page');
    expect(pageOf({ page: { break: 'yes', orientation: 'sideways' } })).toEqual(pageOf(section));
    expect(sameTemplate(documentTpl, paged(paged(documentTpl, 'indexList', { break: true }), 'indexList', { break: false }))).toBe(true);
  });

  test('a report without page settings has no page blocks', () => {
    expect(build(documentTpl).blocks.some(b => b.type === 'page')).toBe(false);
  });

  test('a section starts on a new page in Word and when the web page is printed', () => {
    const doc = build(paged(documentTpl, 'indexList', { break: true }));
    const at = kinds(doc).indexOf('page');
    expect(kinds(doc)[at + 1]).toMatch(/Index/);
    const xml = buildDocumentXml(doc);
    expect(xml).toMatch(/Heading1"\/><w:pageBreakBefore\/><\/w:pPr><w:bookmarkStart[^>]*\/><w:r><w:t xml:space="preserve">\d+ Index/);
    expect(xml.match(/<w:sectPr>/g)).toHaveLength(2);
    const html = renderReport(doc, 'html').data;
    expect(html).toMatch(/<div class="page">\s*<h2[^>]*>[^<]*Index/);
    expect(html).toMatch(/<\/table>\s*<\/div>\s*<\/body>/);
    expect(renderReport(doc, 'markdown').data).toBe(renderReport(build(documentTpl), 'markdown').data);
  });

  test('every table of the table details gets its own page, the first stays under the chapter heading', () => {
    const doc = build(paged(documentTpl, 'entityDetail', { tableBreak: true }));
    const list = kinds(doc);
    expect(list.filter(k => k === 'page')).toHaveLength(2);
    expect(list[list.indexOf('page') + 1]).toContain('t2');
    expect(list[list.lastIndexOf('page') + 1]).toContain('t3');
    expect(buildDocumentXml(doc).split(BREAK)).toHaveLength(3 + 1);
  });

  test('a section on its side turns the paper for itself only', () => {
    const doc = build(paged(documentTpl, 'entityDetail', { orientation: 'landscape' }));
    expect(kinds(doc).filter(k => k.startsWith('page'))).toEqual(['page:true', 'page:false']);
    const sections = buildDocumentXml(doc).split('<w:sectPr>').slice(1);
    expect(sections).toHaveLength(4);
    expect(sections.map(s => s.includes(LANDSCAPE))).toEqual([false, false, true, false]);
    expect(sections[1]).toContain('r:id="header"');
    expect(sections[2]).toContain('r:id="headerTurned"');
    expect(sections.filter(s => s.includes('<w:pgNumType w:start="1"/>'))).toHaveLength(1);
    const files = Buffer.from(renderDocx(doc)).toString('latin1');
    expect(files).toContain('word/headerTurned.xml');
    const html = renderReport(doc, 'html').data;
    expect(html).toContain('<div class="page landscape">');
    expect(html).toContain('<div class="page portrait">');
    expect(html).toContain('@page landscape{size:A4 landscape}');
  });

  test('tables with a page of their own stay turned like their section when the web page is printed', () => {
    const doc = build(paged(documentTpl, 'entityDetail', { orientation: 'landscape', tableBreak: true }));
    const html = renderReport(doc, 'html').data;
    expect(html.match(/<div class="page landscape">/g)).toHaveLength(3);
    expect(html.match(/<div class="page portrait">/g)).toHaveLength(1);
    expect(html).not.toContain('<div class="page">');
  });

  test('the total of pages leaves the cover out when the paper turns', () => {
    const turned = build(paged(documentTpl, 'entityDetail', { orientation: 'landscape' }));
    expect(buildFooterXml(turned)).toMatch(/ = .* NUMPAGES .* - 1 /);
    expect(buildFooterXml(turned)).not.toContain('SECTIONPAGES');
    expect(buildFooterXml(build(paged(documentTpl, 'entityDetail', { break: true })))).toContain('SECTIONPAGES');
  });

  test('a section that says what the document says does not turn anything', () => {
    const doc = build(paged(setLayout(documentTpl, { landscape: true }), 'entityDetail', { orientation: 'landscape' }));
    expect(doc.blocks.some(b => b.type === 'page')).toBe(false);
    expect(buildDocumentXml(doc)).not.toContain(PORTRAIT);
  });

  test('no empty page behind the cover when the first section starts a page or turns', () => {
    const first = documentTpl.sections[0].type;
    const broken = buildDocumentXml(build(paged(documentTpl, first, { break: true })));
    expect(broken).not.toContain(BREAK.concat('<w:pStyle'));
    expect(broken.slice(0, broken.indexOf('Contents')).includes(BREAK)).toBe(false);
    const turned = buildDocumentXml(build(paged(documentTpl, first, { orientation: 'landscape' })));
    const sections = turned.split('<w:sectPr>').slice(1);
    expect(sections.map(s => s.includes(LANDSCAPE))).toEqual([false, true, false]);
  });

  test('without a cover the first section can leave the title page behind', () => {
    const plain = setLayout(documentTpl, { cover: false });
    const xml = buildDocumentXml(build(paged(plain, plain.sections[0].type, { break: true })));
    expect(xml.slice(0, xml.indexOf('Contents'))).toContain(BREAK);
  });

  test('with several models the name of a model goes onto the new page with its first section', () => {
    const tpl = paged(documentTpl, 'modelSummary', { break: true });
    const list = kinds(build(tpl, [model, { ...model, name: 'Stock' }]));
    expect(list[list.indexOf('1 Shop') - 1]).toBe('page');
    expect(list[list.indexOf('2 Stock') - 1]).toBe('page');
  });
});

describe('templates as a file', () => {
  test('the built-in templates are written out in the language of the app', () => {
    const [first, second] = getDefaultReportTemplates('zhTW');
    const saved = saveReportTemplate({}, { ...first, defName: 'Mine' }, 'zhTW');
    expect(getReportTemplates(saved).map(t => t.defName).slice(0, 2)).toEqual(['Mine', second.defName]);
    expect(getReportTemplates(removeReportTemplate({}, first.id, 'zhTW'))[0].defName).toBe(second.defName);
  });

  const mine = paged(setLayout(documentTpl, { author: 'Tony' }), 'entityDetail', { tableBreak: true, orientation: 'landscape' });

  test('an exported template comes back the same, under an id of its own', () => {
    const { templates, skipped } = importReportTemplates(exportReportTemplates([mine]), []);
    expect(skipped).toBe(0);
    expect(templates).toHaveLength(1);
    expect(templates[0].id).not.toBe(mine.id);
    const strip = t => ({ ...t, id: '', sections: t.sections.map(s => ({ ...s, id: '' })) });
    expect(strip(templates[0])).toEqual(strip(mine));
    expect(new Set(templates[0].sections.map(s => s.id)).size).toBe(mine.sections.length);
  });

  test('a name that is taken gets a number', () => {
    const file = exportReportTemplates([mine, mine]);
    const names = importReportTemplates(file, [mine]).templates.map(t => t.defName);
    expect(names).toEqual([`${mine.defName} (2)`, `${mine.defName} (3)`]);
  });

  test('what is no template is skipped, what is no file of templates is refused', () => {
    const broken = [null, 'x', { id: 'a', defName: 'A', kind: 'document', sections: [null] },
      { id: 'b', defName: 'B', kind: 'document', sections: [{ type: 'nonsense' }] }];
    const file = JSON.stringify({ type: 'mypd-report-templates', version: 1, templates: [mine, ...broken] });
    expect(importReportTemplates(file, [])).toMatchObject({ skipped: 4, templates: [{ defName: mine.defName }] });
    ['not json', '[]', JSON.stringify({ name: 'a project', entities: [] }), JSON.stringify({ type: 'mypd-report-templates' })]
      .forEach(text => expect(importReportTemplates(text, []).templates).toBeNull());
  });
});
