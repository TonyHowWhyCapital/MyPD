// Reading and extending a PDF as the browser prints it: plain objects behind a classic
// cross-reference table, streams of a stated length. The file is handled as a string of
// one character per byte.

const REF = /(\d+) 0 R/g;

// Where the value that follows `key` lies in a dictionary: a nested dictionary, an array,
// or a single token such as a number or a reference.
const locate = (dict, key) => {
  const found = new RegExp(`${key}(?![A-Za-z0-9])\\s*`).exec(dict);
  if (!found) return null;
  const from = found.index + found[0].length;
  const pairs = { '<<': '>>', '[': ']' };
  const open = dict.startsWith('<<', from) ? '<<' : dict[from];
  if (!pairs[open]) {
    return { from, to: from + /^(\d+ 0 R|\/?[^\s/<>[\]]+)/.exec(dict.slice(from))[0].length };
  }
  let depth = 0;
  for (let i = from; i < dict.length; i += 1) {
    if (dict.startsWith(open, i)) {
      depth += 1;
      i += open.length - 1;
    } else if (dict.startsWith(pairs[open], i)) {
      depth -= 1;
      i += open.length - 1;
      if (!depth) return { from, to: i + 1 };
    }
  }
  return null;
};

export const valueOf = (dict, key) => {
  const at = locate(dict, key);
  return at ? dict.slice(at.from, at.to) : null;
};

// The dictionary with `value` under `key`, in place of what was there.
export const withValue = (dict, key, value) => {
  const at = locate(dict, key);
  return at ? `${dict.slice(0, at.from)}${value}${dict.slice(at.to)}` : `${dict.slice(0, -2)} ${key} ${value}>>`;
};

const numbersOf = text => (text.match(/-?[\d.]+/g) || []).map(Number);
const refOf = text => (text ? Number((/^(\d+) 0 R/.exec(text.trim()) || [])[1]) || 0 : 0);

export const readPdf = (bytes) => {
  const text = Buffer.from(bytes).toString('latin1');
  const startxref = Number((/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text) || [])[1]);
  if (!startxref || !text.startsWith('xref', startxref)) throw new Error('Unsupported PDF');
  const offsets = {};
  // The newest table comes first, and what it lists stands over the tables before it.
  const tableAt = (at) => {
    const trailerAt = text.indexOf('trailer', at);
    let first = 0;
    let n = 0;
    text.slice(at + 4, trailerAt).split(/\r?\n/).forEach((line) => {
      const head = /^(\d+) (\d+)\s*$/.exec(line);
      const entry = /^(\d{10}) \d{5} ([nf])/.exec(line);
      if (head) {
        first = Number(head[1]);
        n = 0;
      } else if (entry) {
        if (entry[2] === 'n' && offsets[first + n] === undefined) offsets[first + n] = Number(entry[1]);
        n += 1;
      }
    });
    const found = valueOf(text.slice(trailerAt), 'trailer');
    const before = Number(valueOf(found, '/Prev'));
    if (before && text.startsWith('xref', before)) tableAt(before);
    return found;
  };
  const trailer = tableAt(startxref);
  // An object as its dictionary (or other value) and, for a stream, where its data lies.
  const object = (num) => {
    const at = offsets[num];
    const head = at === undefined ? null : /^\d+ 0 obj\s*/.exec(text.slice(at, at + 32));
    if (!head) throw new Error(`Unsupported PDF: object ${num}`);
    const from = at + head[0].length;
    const dict = text.startsWith('<<', from)
      ? valueOf(text.slice(from, from + 65536), '') || valueOf(text.slice(from), '')
      : text.slice(from, text.indexOf('endobj', from)).trim();
    const marker = /^\s*stream\r?\n/.exec(text.slice(from + dict.length, from + dict.length + 16));
    if (!marker) return { dict, data: '' };
    const start = from + dict.length + marker[0].length;
    return { dict, data: text.slice(start, start + Number(valueOf(dict, '/Length'))) };
  };
  const pagesUnder = (num) => {
    const { dict } = object(num);
    if (!/\/Type\s*\/Pages/.test(dict)) return [num];
    return [...valueOf(dict, '/Kids').matchAll(REF)].flatMap(m => pagesUnder(Number(m[1])));
  };
  const catalog = object(refOf(valueOf(trailer, '/Root'))).dict;
  const pages = pagesUnder(refOf(valueOf(catalog, '/Pages')));
  const boxOf = (num) => {
    const { dict } = object(num);
    const box = valueOf(dict, '/MediaBox');
    return box ? numbersOf(box) : boxOf(refOf(valueOf(dict, '/Parent')));
  };
  // Where every named destination lies, as the index of its page.
  const destinations = () => {
    const held = valueOf(catalog, '/Dests');
    if (!held) return {};
    const dict = refOf(held) ? object(refOf(held)).dict : held;
    return [...dict.matchAll(/\/([^\s[/]+)\s*\[\s*(\d+) 0 R/g)].reduce((out, m) => {
      const index = pages.indexOf(Number(m[2]));
      return index < 0 ? out : { ...out, [m[1]]: index };
    }, {});
  };
  return {
    text, startxref, trailer, offsets, object, pages, boxOf, destinations,
    size: Number(valueOf(trailer, '/Size')),
  };
};

// The file with `objects` ({ num, body }) added behind it: new ones, or newer versions of
// objects it already has.
export const appendObjects = (pdf, objects) => {
  let out = pdf.text.endsWith('\n') ? pdf.text : `${pdf.text}\n`;
  const entries = objects.map(({ num, body }) => {
    const at = out.length;
    out += `${num} 0 obj\n${body}\nendobj\n`;
    return `${num} 1\n${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const xref = out.length;
  const size = Math.max(pdf.size, ...objects.map(o => o.num + 1));
  const info = valueOf(pdf.trailer, '/Info');
  out += `xref\n0 1\n0000000000 65535 f \n${entries.join('')}trailer\n<</Size ${size} /Root ${valueOf(pdf.trailer, '/Root')}${info ? ` /Info ${info}` : ''} /Prev ${pdf.startxref}>>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(out, 'latin1'));
};

const hexText = text => `<FEFF${[...String(text)].map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`
  .toUpperCase();

// One file of the pages of all `parts` ({ bytes, keeps }), in order. Named destinations
// come along where the part's `keeps(name)` says so.
export const mergePdfs = (parts, title = '') => {
  let out = '%PDF-1.4\n%\xD3\xEB\xE9\xE1\n';
  const offsets = [];
  const write = (num, body) => {
    offsets[num] = out.length;
    out += `${num} 0 obj\n${body}\nendobj\n`;
  };
  const [CATALOG, PAGES, INFO] = [1, 2, 3];
  let base = INFO;
  const kids = [];
  const dests = [];
  parts.forEach(({ bytes, keeps }) => {
    const pdf = readPdf(bytes);
    const start = base;
    const moved = text => text.replace(REF, (m, n) => `${Number(n) + start} 0 R`);
    const skipped = [refOf(valueOf(pdf.trailer, '/Root')), refOf(valueOf(pdf.trailer, '/Info'))];
    Object.keys(pdf.offsets).map(Number).filter(num => num && !skipped.includes(num)).forEach((num) => {
      const { dict, data } = pdf.object(num);
      const own = pdf.pages.includes(num)
        ? withValue(withValue(moved(dict), '/MediaBox', `[${pdf.boxOf(num).join(' ')}]`), '/Parent', `${PAGES} 0 R`)
        : moved(dict);
      write(num + start, data ? `${own}\nstream\n${data}\nendstream` : own);
    });
    kids.push(...pdf.pages.map(num => num + start));
    const held = valueOf(pdf.object(skipped[0]).dict, '/Dests');
    const named = held && refOf(held) ? pdf.object(refOf(held)).dict : held || '';
    [...named.matchAll(/\/([^\s[/<>]+)\s*(\[[^\]]*\])/g)].filter(m => keeps(m[1]))
      .forEach(m => dests.push(`/${m[1]} ${moved(m[2])}`));
    base += pdf.size;
  });
  write(CATALOG, `<</Type /Catalog /Pages ${PAGES} 0 R /Dests <<${dests.join(' ')}>>>>`);
  write(PAGES, `<</Type /Pages /Count ${kids.length} /Kids [${kids.map(k => `${k} 0 R`).join(' ')}]>>`);
  write(INFO, `<</Title ${hexText(title)} /Producer (MyPD)>>`);
  const xref = out.length;
  const size = base + 1;
  const rows = Array.from({ length: size }, (v, num) => (offsets[num] === undefined
    ? `0000000000 ${num ? '00000' : '65535'} f \n` : `${String(offsets[num]).padStart(10, '0')} 00000 n \n`));
  out += `xref\n0 ${size}\n${rows.join('')}trailer\n<</Size ${size} /Root ${CATALOG} 0 R /Info ${INFO} 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(out, 'latin1'));
};

const stream = (dict, data) => `<<${dict} /Length ${data.length}>>\nstream\n${data}\nendstream`;
const inner = dict => dict.slice(2, -2);

// Lays pages of `stamps` over pages of `pdf`. `placements`: for every page of `pdf` a list
// of { page, x, y, width, height }: the page of `stamps` to draw, where its lower left
// corner goes, and how much of it, from its upper left corner, is drawn. All in points.
export const stampPdf = (pdfBytes, stampBytes, placements) => {
  const pdf = readPdf(pdfBytes);
  const from = readPdf(stampBytes);
  const base = pdf.size;
  const moved = text => text.replace(REF, (m, n) => `${Number(n) + base} 0 R`);
  // Everything the stamps are made of comes along under numbers of its own.
  const copies = Object.keys(from.offsets).map(Number).filter(Boolean).map((num) => {
    const { dict, data } = from.object(num);
    return { num: num + base, body: data ? `${moved(dict)}\nstream\n${data}\nendstream` : moved(dict) };
  });
  let next = base + from.size;
  const take = () => {
    next += 1;
    return next - 1;
  };
  const forms = {};
  const formOf = ({ page, width, height }) => {
    const key = [page, width, height].join(' ');
    if (!forms[key]) {
      const { dict } = from.object(from.pages[page]);
      const [, , , top] = from.boxOf(from.pages[page]);
      const content = from.object(refOf(valueOf(dict, '/Contents')));
      const filter = valueOf(content.dict, '/Filter');
      const held = valueOf(dict, '/Resources');
      const resources = moved(refOf(held) ? from.object(refOf(held)).dict : held);
      forms[key] = {
        num: take(),
        top,
        body: stream(`/Type /XObject /Subtype /Form /BBox [0 ${top - height} ${width} ${top}] /Resources ${resources}${filter ? ` /Filter ${filter}` : ''}`, content.data),
      };
    }
    return forms[key];
  };
  const save = { num: take(), body: stream('', 'q') };
  const changed = pdf.pages.flatMap((num, index) => {
    const list = placements[index] || [];
    if (!list.length) return [];
    const { dict } = pdf.object(num);
    const drawn = list.map((p) => {
      const form = formOf(p);
      return { name: `/MyPD${form.num}`, num: form.num, x: p.x, y: p.y - (form.top - p.height) };
    });
    const marks = { num: take(), body: stream('', `Q\n${drawn.map(d => `q 1 0 0 1 ${d.x.toFixed(2)} ${d.y.toFixed(2)} cm ${d.name} Do Q`).join('\n')}`) };
    const names = drawn.map(d => `${d.name} ${d.num} 0 R`).join(' ');
    const held = valueOf(dict, '/Resources');
    const resources = held && refOf(held) ? pdf.object(refOf(held)).dict : held || '<<>>';
    const xobjects = valueOf(resources, '/XObject');
    const own = xobjects && refOf(xobjects) ? pdf.object(refOf(xobjects)).dict : xobjects;
    const merged = withValue(resources, '/XObject', `<<${own ? inner(own) : ''} ${names}>>`);
    const contents = valueOf(dict, '/Contents') || '';
    const before = contents.startsWith('[') ? contents.slice(1, -1) : contents;
    const page = withValue(
      withValue(dict, '/Resources', merged), '/Contents', `[${save.num} 0 R ${before} ${marks.num} 0 R]`,
    );
    return [marks, { num, body: page }];
  });
  if (!changed.length) return Uint8Array.from(pdfBytes);
  return appendObjects(pdf, [...copies, save, ...Object.values(forms).map(({ num, body }) => ({ num, body })), ...changed]);
};
