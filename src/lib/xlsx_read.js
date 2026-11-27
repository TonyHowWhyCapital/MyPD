import zlib from 'zlib';

// A small reader of .xlsx and .csv files: the first sheet as rows of strings. A number
// comes back as the text Excel stores for it, an empty cell as ''.

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

const text = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');

// -> Map of entry name -> () => Uint8Array
const zipEntries = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== EOCD) {
    end -= 1;
  }
  if (end < 0) {
    throw new Error('not a zip file');
  }
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(pos, true) !== CENTRAL) {
      throw new Error('broken zip directory');
    }
    const method = view.getUint16(pos + 10, true);
    const size = view.getUint32(pos + 20, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const offset = view.getUint32(pos + 42, true);
    const name = text(bytes.subarray(pos + 46, pos + 46 + nameLength));
    entries.set(name, () => {
      if (view.getUint32(offset, true) !== LOCAL) {
        throw new Error('broken zip entry');
      }
      const nameEnd = offset + 30 + view.getUint16(offset + 26, true);
      const start = nameEnd + view.getUint16(offset + 28, true);
      const data = bytes.subarray(start, start + size);
      if (method === 0) {
        return data;
      }
      if (method === 8) {
        return zlib.inflateRawSync(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
      }
      throw new Error(`unsupported zip method ${method}`);
    });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'',
};
const unescapeXml = str => str.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code) => {
  if (code[0] === '#') {
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return String.fromCodePoint(point);
  }
  return ENTITIES[code] !== undefined ? ENTITIES[code] : all;
});

// the text of every <t> inside `xml`: a rich text cell is split into runs
const textOf = xml => (xml.match(/<t(?:\s[^>]*)?>[\s\S]*?<\/t>|<t\/>/g) || [])
  .map(t => unescapeXml(t.replace(/^<t(?:\s[^>]*)?>|<\/t>$|<t\/>/g, ''))).join('');

const sharedStrings = xml => (xml.match(/<si(?:\s[^>/]*)?>[\s\S]*?<\/si>|<si\/>/g) || [])
  .map(si => textOf(si.replace(/<rPh[\s\S]*?<\/rPh>/g, '')));

const columnIndex = (ref) => {
  const letters = /^[A-Z]+/.exec(ref);
  return letters ? [...letters[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : -1;
};

const attr = (tag, name) => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return found ? unescapeXml(found[1]) : '';
};

const cellValue = (tag, inner, strings) => {
  const type = attr(tag, 't');
  if (type === 'inlineStr') {
    return textOf(inner);
  }
  const raw = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
  if (!raw) {
    return '';
  }
  const value = unescapeXml(raw[1]);
  if (type === 's') {
    return strings[Number(value)] || '';
  }
  if (type === 'b') {
    return value === '1' ? 'TRUE' : 'FALSE';
  }
  return value;
};

const sheetRows = (xml, strings) => {
  const rows = [];
  let sequence = 0;
  (xml.match(/<row(?:\s[^>/]*)?>[\s\S]*?<\/row>|<row(?:\s[^>/]*)?\/>/g) || []).forEach((rowXml) => {
    const rowTag = /^<row[^>]*>/.exec(rowXml)[0];
    const given = Number(attr(rowTag, 'r'));
    const index = given > 0 ? given - 1 : sequence;
    sequence = index + 1;
    const cells = [];
    let next = 0;
    (rowXml.match(/<c(?:\s[^>/]*)?(?:\/>|>[\s\S]*?<\/c>)/g) || []).forEach((cellXml) => {
      const tag = /^<c[^>]*?\/?>/.exec(cellXml)[0];
      const column = columnIndex(attr(tag, 'r'));
      const at = column >= 0 ? column : next;
      next = at + 1;
      cells[at] = cellValue(tag, cellXml.slice(tag.length), strings);
    });
    rows[index] = Array.from(cells, c => (c === undefined ? '' : c));
  });
  return Array.from(rows, r => r || []);
};

const firstSheetPath = (entries) => {
  const read = name => (entries.has(name) ? text(entries.get(name)()) : '');
  const sheetTag = /<sheet\s[^>]*>/.exec(read('xl/workbook.xml'));
  const rels = read('xl/_rels/workbook.xml.rels');
  if (sheetTag) {
    const id = attr(sheetTag[0], 'r:id');
    const rel = (rels.match(/<Relationship\s[^>]*>/g) || []).find(r => attr(r, 'Id') === id);
    if (rel) {
      const target = attr(rel, 'Target');
      return target[0] === '/' ? target.slice(1) : `xl/${target}`;
    }
  }
  return 'xl/worksheets/sheet1.xml';
};

export const readXlsx = (input) => {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const entries = zipEntries(bytes);
  const path = firstSheetPath(entries);
  if (!entries.has(path)) {
    throw new Error('no worksheet found');
  }
  const strings = entries.has('xl/sharedStrings.xml')
    ? sharedStrings(text(entries.get('xl/sharedStrings.xml')())) : [];
  return sheetRows(text(entries.get(path)()), strings);
};

export const parseCsv = (source) => {
  const input = source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source;
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
};

// -> rows of strings from the bytes of a .xlsx or .csv file, told apart by the name
export const readTable = (bytes, fileName = '') => (/\.csv$/i.test(fileName)
  ? parseCsv(text(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)))
  : readXlsx(bytes));
