// Cells of a result as text: for the grid, the clipboard and the export. Pure.
//
// A Cell is what model.js reads from a unit file: null, a string, a number, a boolean, or
// {clipped, length, binary}. A text longer than the tool keeps is {clipped, length} with the head
// of the text; a binary value is always {clipped, length, binary: true}, `clipped` being its hex
// and `length` its bytes (all of it when clipped.length === 2 * length).

/** @typedef {import('./model').Cell} Cell */
/** @typedef {import('./model').Column} Column */

export const MIN_WIDTH = 60;
export const MAX_WIDTH = 420;
export const MEASURED_ROWS = 200;
export const CHAR_WIDTH = 7.5;
export const PADDING = 26;
// what the sort mark takes after a column's name, in characters: its glyph and a priority digit
const MARK_UNITS = 3;

// BIGINT, TINYINT, SMALLINT, INTEGER, NUMERIC, DECIMAL, FLOAT, REAL, DOUBLE: the driver sends
// large ones as text, they still read as numbers
export const NUMERIC_TYPES = [-6, -5, 2, 3, 4, 5, 6, 7, 8];

const isClipped = cell => cell !== null && typeof cell === 'object';
const isPartial = cell => isClipped(cell)
  && (cell.binary ? cell.clipped.length < 2 * cell.length : cell.clipped.length < cell.length);

const isNull = cell => cell === null || cell === undefined;

// What the grid draws for NULL, and what a copy writes for it, as SQL Server Management Studio
// copies it: pasted, a NULL is then told from an empty text. A file keeps NULL an empty field.
export const NULL_TEXT = 'NULL';

// the text of a value that is not NULL: a clipped value is what there is of it, binary is its hex
// after `0x`, booleans are true and false
const valueText = (cell) => {
  if (isClipped(cell)) {
    return cell.binary ? `0x${cell.clipped}` : cell.clipped;
  }
  return `${cell}`;
};

/**
 * The plain text of a cell as a copy writes it: NULL is NULL, an empty text is empty.
 * @param {Cell} cell
 * @returns {string}
 */
export const copyText = cell => (isNull(cell) ? NULL_TEXT : valueText(cell));

/**
 * What the grid draws.
 * @param {Cell} cell
 * @param {Column} [column]
 * @returns {{text: string, kind: 'null'|'number'|'boolean'|'text'|'binary', align: 'left'|'right',
 *   full: string, partial: boolean, length: number}}
 *   text: what is drawn (NULL, or the head of a clipped value ending in "…")
 *   full: all there is of the value, for the title
 *   partial: part of the value is missing; length: its whole size (characters or bytes),
 *   0 for a value that was not clipped
 */
export const displayCell = (cell, column) => {
  if (isNull(cell)) {
    return {
      text: NULL_TEXT, kind: 'null', align: 'left', full: '', partial: false, length: 0,
    };
  }
  const full = valueText(cell);
  if (isClipped(cell)) {
    const partial = isPartial(cell);
    return {
      text: partial ? `${full}…` : full,
      kind: cell.binary ? 'binary' : 'text',
      align: 'left',
      full,
      partial,
      length: cell.length,
    };
  }
  const numeric = typeof cell === 'number'
    || (typeof cell === 'string' && !!column && NUMERIC_TYPES.includes(column.jdbcType));
  const kind = numeric ? 'number' : 'text';
  return {
    text: full,
    kind: typeof cell === 'boolean' ? 'boolean' : kind,
    align: numeric ? 'right' : 'left',
    full,
    partial: false,
    length: 0,
  };
};

// A field that holds a tab, a line break or a quote is quoted, so Excel and the like paste it
// as one cell
const field = text => (/[\t\r\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/**
 * One row as tab separated text for a copy, without a header.
 * @param {Cell[]} row
 * @returns {string}
 */
export const rowText = row => row.map(cell => field(copyText(cell))).join('\t');

/**
 * The whole result as tab separated text for a copy: the header line, then every row.
 * @param {Column[]} columns
 * @param {Cell[][]} rows
 * @returns {string}
 */
export const resultText = (columns, rows) => [
  columns.map(c => field(c.name)).join('\t'),
  ...rows.map(rowText),
].join('\n');

// A file is read without the grid beside it: a value that is not all there says so. NULL is an
// empty field, as CSV and a spreadsheet's empty cell hold it.
const exportText = cell => (isNull(cell) ? '' : `${valueText(cell)}${isPartial(cell) ? '…' : ''}`);

/**
 * The matrix `toCsv` and `toXlsx` of lib/grid_export.js take: the column names, then the rows.
 * A number stays a number, so Excel computes with it; everything else is text. A value that
 * was cut ends in "…".
 * @param {Column[]} columns
 * @param {Cell[][]} rows
 * @returns {Array<Array<string|number>>}
 */
export const exportMatrix = (columns, rows) => [
  columns.map(c => c.name),
  ...rows.map(row => row.map(cell => (typeof cell === 'number' ? cell : exportText(cell)))),
];

const isWide = (code) => {
  // Hangul jamo, CJK and Hangul blocks, compatibility ideographs, fullwidth forms, astral planes
  return (code >= 0x1100 && code <= 0x115f)
    || (code >= 0x2e80 && code <= 0xa4cf)
    || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xfe30 && code <= 0xfe6f)
    || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6)
    || code >= 0x10000;
};

// Width of the start of a text in characters, a wide one counting two. Stops once the clamp is
// out of reach, so a value of 32768 characters costs no more than a short one. A caller with a
// wider clamp than the initial widths (a best fit) says how far it reaches.
export const widthOf = (text, reach = MAX_WIDTH / CHAR_WIDTH) => {
  let units = 0;
  const chars = text.length;
  for (let i = 0; i < chars && units <= reach; i += 1) {
    const code = text.codePointAt(i);
    if (code > 0xffff) {
      i += 1;
    }
    units += isWide(code) ? 2 : 1;
  }
  return units;
};

/**
 * Initial column widths in px: the widest of the header (its name and the sort mark after it) and
 * the first 200 rows, a wide character (CJK) counting double, kept between 60 and 420.
 * @param {Column[]} columns
 * @param {Cell[][]} rows
 * @returns {number[]}
 */
export const measureColumns = (columns, rows) => {
  const sample = rows.slice(0, MEASURED_ROWS);
  return columns.map((column, at) => {
    const units = sample.reduce(
      (most, row) => Math.max(most, widthOf(displayCell(row[at], column).text)),
      widthOf(column.name) + MARK_UNITS,
    );
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.ceil(units * CHAR_WIDTH) + PADDING));
  });
};
