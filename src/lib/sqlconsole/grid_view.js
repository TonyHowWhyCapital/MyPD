// How a result is shown: a view over rows and columns that are never changed. Pure.
//
// GridView = { order: number[], sorts: [{key, dir: 'asc' | 'desc'}] }
//   order  the columns left to right, each an index into the result's columns
//   sorts  as toggleSort of lib/grid_util.js keeps them; key is an index into the result's columns
//
// Whatever names a row or a column (the selection, the menu's target, the rows handed to "copy as
// SQL", the widths) names it by its place in the result, not on the screen, so a sort or a moved
// column cannot make any of them point at something else. A row order is the list of the
// result's row indexes top to bottom, or null while no sort holds and the rows are as the
// database gave them.
import {
  NUMERIC_TYPES, cellText, displayCell, resultText, rowText, widthOf,
} from './cells';

/** @typedef {import('./model').Cell} Cell */
/** @typedef {import('./model').Column} Column */

/** @returns {{order: number[], sorts: Array}} every column in the result's order, no sort */
export const plainView = columnCount => ({
  order: Array.from({ length: columnCount }, (_, at) => at),
  sorts: [],
});

/** The columns are not in the result's order. */
export const isMoved = view => view.order.some((column, at) => column !== at);

// kinds of cell, in the order they sort
const NULL = 0;
const BOOLEAN = 1;
const NUMBER = 2;
const TEXT = 3;
const BINARY = 4;

// one collator for every comparison: building one per call would cost 10,000 rows a hundred
// thousand of them. These are the options the other grids sort text with.
const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// A number as a decimal text, compared digit by digit: a BIGINT or a NUMERIC the driver sent as
// text has more digits than a double keeps.
const PLAIN = /^([+-]?)(\d*)\.?(\d*)$/;
const EXPONENT = /^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/;

const parseDecimal = (text) => {
  const match = PLAIN.exec(text);
  if (!match || (match[2] === '' && match[3] === '')) {
    return null;
  }
  const int = match[2].replace(/^0+/, '');
  const frac = match[3].replace(/0+$/, '');
  return { negative: match[1] === '-' && (int !== '' || frac !== ''), int, frac };
};

const compareMagnitude = (a, b) => {
  if (a.int.length !== b.int.length) {
    return a.int.length < b.int.length ? -1 : 1;
  }
  if (a.int !== b.int) {
    return a.int < b.int ? -1 : 1;
  }
  // digit strings with no trailing zero: the longer one only wins when the shorter is its head
  if (a.frac !== b.frac) {
    return a.frac < b.frac ? -1 : 1;
  }
  return 0;
};

const compareDecimals = (a, b) => {
  if (a.negative !== b.negative) {
    return a.negative ? -1 : 1;
  }
  const magnitude = compareMagnitude(a, b);
  return a.negative ? -magnitude : magnitude;
};

// What one cell is when it is sorted. Made once per cell and sort key, so the comparator of
// 10,000 rows draws nothing and allocates nothing.
//   r: kind; n: the number (or 0 or 1 of a boolean); d: its decimal when it has an exact one;
//   t: the text (or the lowercase hex of a binary value)
const sortKey = (cell, column) => {
  if (cell === null || cell === undefined) {
    return { r: NULL };
  }
  if (typeof cell === 'boolean') {
    return { r: BOOLEAN, n: cell ? 1 : 0 };
  }
  if (typeof cell === 'number') {
    return Number.isNaN(cell)
      ? { r: TEXT, t: 'NaN' }
      : { r: NUMBER, n: cell, d: parseDecimal(`${cell}`) };
  }
  if (typeof cell === 'string') {
    if (column && NUMERIC_TYPES.includes(column.jdbcType)) {
      const d = parseDecimal(cell);
      if (d) {
        return { r: NUMBER, n: Number(cell), d };
      }
      // 1e5 reads as a number, NaN, Infinity and the like stay text
      if (EXPONENT.test(cell) && Number.isFinite(Number(cell))) {
        return { r: NUMBER, n: Number(cell), d: null };
      }
    }
    return { r: TEXT, t: cell };
  }
  return cell.binary ? { r: BINARY, t: cell.clipped.toLowerCase() } : { r: TEXT, t: cell.clipped };
};

const byValue = (a, b) => (a < b ? -1 : (a > b ? 1 : 0));

const compareKeys = (a, b) => {
  if (a.r !== b.r) {
    return a.r - b.r;
  }
  switch (a.r) {
    case NULL:
      return 0;
    case BOOLEAN:
      return byValue(a.n, b.n);
    // a double has no digits to compare past what it holds
    case NUMBER:
      return a.d && b.d ? compareDecimals(a.d, b.d) : byValue(a.n, b.n);
    case TEXT:
      return COLLATOR.compare(a.t, b.t);
    default:
      return byValue(a.t, b.t);
  }
};

/**
 * Orders two cells of one column, ascending: NULL, then booleans, numbers, text, binary. A number
 * is a JS number, or a string in a numeric column that reads as a decimal, and is compared by its
 * value exactly. A clipped text sorts by what there is of it, binary by its hex.
 * @param {Cell} a
 * @param {Cell} b
 * @param {Column} [column]
 * @returns {number}
 */
export const compareCells = (a, b, column) => compareKeys(sortKey(a, column), sortKey(b, column));

/**
 * The rows top to bottom, as indexes into the result's rows. Descending reverses what ascending
 * says, so NULL comes last; rows that compare equal keep the order the database gave them, in
 * both directions.
 * @param {Array<{key: number, dir: string}>} sorts
 * @param {Column[]} columns
 * @param {Cell[][]} rows
 * @returns {number[]|null}  null: no sort, the rows as they are
 */
export const rowOrder = (sorts, columns, rows) => {
  const used = sorts.filter(sort => columns[sort.key]);
  if (used.length === 0) {
    return null;
  }
  const keys = used.map(sort => rows.map(row => sortKey(row[sort.key], columns[sort.key])));
  return rows.map((row, at) => at).sort((x, y) => {
    for (let i = 0; i < used.length; i += 1) {
      const result = compareKeys(keys[i][x], keys[i][y]);
      if (result !== 0) {
        return used[i].dir === 'desc' ? -result : result;
      }
    }
    // the engine's sort is stable, but this order must not depend on that
    return x - y;
  });
};

/** The columns in the view's order. */
export const shownColumns = (view, columns) => view.order.map(at => columns[at]);

/** One row's cells in the view's order. */
export const shownRow = (view, row) => view.order.map(at => row[at]);

/**
 * Every row, sorted and with the columns in the view's order: what copying all and the exports
 * write.
 * @param {{order: number[]}} view
 * @param {Cell[][]} rows
 * @param {number[]|null} order  rowOrder of the same rows
 * @returns {Cell[][]}
 */
export const shownRows = (view, rows, order) => (order || rows.map((row, at) => at))
  .map(at => shownRow(view, rows[at]));

export const FIT_LIMIT = 40;
// A text longer than the widest a fit can give is not worth telling apart: reached at the wider
// of the clamp and of a font narrower than the estimate's characters.
const FIT_REACH = 200;

// the text of a cell without the work of displayCell: only to tell which are the longest
const roughText = (cell) => {
  if (cell === null || cell === undefined) {
    return 'NULL';
  }
  if (typeof cell === 'object') {
    return cell.binary ? `0x${cell.clipped}` : cell.clipped;
  }
  return `${cell}`;
};

/**
 * What a column's best width is measured from: its name, then the `limit` drawn texts that are the
 * longest by the estimate of cells.js. Measuring all of 10,000 rows by hundreds of columns is too
 * slow, and the widest of a column is among its longest texts.
 * @param {Column} column
 * @param {Cell[]} cells  the column's cell in every row
 * @param {number} [limit]
 * @returns {string[]}  the name first, then at most `limit` texts, the longest first
 */
export const fitTexts = (column, cells, limit = FIT_LIMIT) => {
  const best = [];
  const held = new Set();
  cells.forEach((cell) => {
    const text = roughText(cell);
    // a text already held is as wide as its twin: it would only crowd out another
    if (limit <= 0 || text === '' || held.has(text)) {
      return;
    }
    const units = widthOf(text, FIT_REACH);
    if (best.length === limit && units <= best[limit - 1].units) {
      return;
    }
    let at = best.length;
    while (at > 0 && best[at - 1].units < units) {
      at -= 1;
    }
    best.splice(at, 0, { cell, text, units });
    held.add(text);
    if (best.length > limit) {
      held.delete(best.pop().text);
    }
  });
  return [column.name, ...best.map(item => displayCell(item.cell, column).text)];
};

/**
 * What a selection copies, the columns in the view's order and the rows in the sort's: a cell is
 * its value, a row is that record's cells as shown, all is the whole result as shown. The
 * selection names places in the result.
 * @param {{order: number[]}} view
 * @param {number[]|null} order  rowOrder of the same rows
 * @param {Object|null} selection  as clampSelection returns it
 * @param {Column[]} columns
 * @param {Cell[][]} rows
 * @returns {string|null}  null: nothing is selected
 */
export const shownSelectionText = (view, order, selection, columns, rows) => {
  if (!selection) {
    return null;
  }
  if (selection.kind === 'all') {
    return resultText(shownColumns(view, columns), shownRows(view, rows, order));
  }
  if (selection.kind === 'row') {
    return rowText(shownRow(view, rows[selection.row]));
  }
  return cellText(rows[selection.row][selection.col]);
};
