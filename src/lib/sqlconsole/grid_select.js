// What is selected in a result grid, and what a copy of it writes. Pure.
//
// Target    = {kind: 'cell', row, col} | {kind: 'row', row} | {kind: 'all'}  what the pointer is on
// Selection = null
//           | {kind: 'all'}
//           | {kind: 'rows', rows: Set<number>, anchor: number}
//           | {kind: 'cells', cells: Map<number, Set<number>>, anchor: {row, col}}
//             cells: a record -> the columns selected in it
// Shape     = {columns: number[], rows: number[]|null, rowCount: number}
//   the drawn order: the view's column order, the row order (null: as the result gave them), and
//   how many rows there are
//
// A selection is a set of records and columns, each named by its place in the result, never by
// where it is drawn: a sort or a moved column does not change what is selected. Only a range
// (Shift, a drag) looks at the drawn order, once, when it is made. A selection is never changed:
// every operation gives a new one, so a Set or a Map may be shared by two of them. The records of
// a range share one set of columns, so 10,000 rows by 50 columns is 10,000 entries, not 500,000.
import { copyText, resultText, rowText } from './cells';
import {
  drawnOrder, shownColumns, shownRow, shownRows,
} from './grid_view';

/** @typedef {import('./model').Cell} Cell */
/** @typedef {import('./model').Column} Column */

const plain = (target) => {
  if (target.kind === 'all') {
    return { kind: 'all' };
  }
  if (target.kind === 'row') {
    return { kind: 'rows', rows: new Set([target.row]), anchor: target.row };
  }
  return {
    kind: 'cells',
    cells: new Map([[target.row, new Set([target.col])]]),
    anchor: { row: target.row, col: target.col },
  };
};

const kindOf = target => (target.kind === 'row' ? 'rows' : 'cells');

// the anchor as the target it was pressed as
const anchorTarget = selection => (selection.kind === 'rows'
  ? { kind: 'row', row: selection.anchor }
  : { kind: 'cell', row: selection.anchor.row, col: selection.anchor.col });

// every item of `list` from one id to the other, whichever comes first; null: one is not in it
const between = (list, a, b) => {
  const x = list.indexOf(a);
  const y = list.indexOf(b);
  return x < 0 || y < 0 ? null : list.slice(Math.min(x, y), Math.max(x, y) + 1);
};

const rowsBetween = (shape, a, b) => {
  if (shape.rows) {
    return between(shape.rows, a, b);
  }
  if (Math.max(a, b) >= shape.rowCount || Math.min(a, b) < 0) {
    return null;
  }
  return Array.from({ length: Math.abs(a - b) + 1 }, (_, at) => Math.min(a, b) + at);
};

/**
 * The selection between two targets of one kind, the rows or the columns taken in the drawn
 * order: the rows from one to the other, or the rectangle of drawn rows by drawn columns. `from`
 * is its anchor. Two targets of different kinds, or not drawn, give the second alone.
 * @param {Object} from
 * @param {Object} to
 * @param {Object} shape
 * @returns {Object}
 */
export const span = (from, to, shape) => {
  if (from.kind !== to.kind || to.kind === 'all') {
    return plain(to);
  }
  const rows = rowsBetween(shape, from.row, to.row);
  if (to.kind === 'row') {
    return rows ? { kind: 'rows', rows: new Set(rows), anchor: from.row } : plain(to);
  }
  const columns = between(shape.columns, from.col, to.col);
  if (!rows || !columns) {
    return plain(to);
  }
  const shared = new Set(columns);
  return {
    kind: 'cells',
    cells: new Map(rows.map(row => [row, shared])),
    anchor: { row: from.row, col: from.col },
  };
};

/**
 * Both selections when they are of one kind (rows, or cells), the anchor of the second; else the
 * second.
 * @param {Object|null} a
 * @param {Object|null} b
 * @returns {Object|null}
 */
export const merge = (a, b) => {
  if (!a || !b || a.kind !== b.kind || a.kind === 'all') {
    return b;
  }
  if (a.kind === 'rows') {
    const rows = new Set(a.rows);
    b.rows.forEach(row => rows.add(row));
    return { kind: 'rows', rows, anchor: b.anchor };
  }
  const cells = new Map(a.cells);
  b.cells.forEach((columns, row) => {
    const held = cells.get(row);
    if (!held) {
      cells.set(row, columns);
      return;
    }
    const both = new Set(held);
    columns.forEach(col => both.add(col));
    cells.set(row, both);
  });
  return { kind: 'cells', cells, anchor: b.anchor };
};

const toggle = (selection, target) => {
  if (selection.kind === 'rows') {
    const rows = new Set(selection.rows);
    if (!rows.delete(target.row)) {
      rows.add(target.row);
    }
    return rows.size ? { kind: 'rows', rows, anchor: target.row } : null;
  }
  const cells = new Map(selection.cells);
  const columns = new Set(selection.cells.get(target.row));
  if (!columns.delete(target.col)) {
    columns.add(target.col);
  }
  if (columns.size) {
    cells.set(target.row, columns);
  } else {
    cells.delete(target.row);
  }
  return cells.size
    ? { kind: 'cells', cells, anchor: { row: target.row, col: target.col } }
    : null;
};

/**
 * The selection after a press on a target.
 *   plain   just the target, which becomes the anchor
 *   extend  (Shift) the range from the anchor to the target, replacing what was selected
 *   add     (Cmd or Ctrl) the target toggled in the selection, and the anchor
 *   both    the range from the anchor, added to what was selected
 * Extending or adding to a selection of the other kind, or to none, is a plain press. Taking the
 * last one out gives null.
 * @param {Object|null} selection  not changed
 * @param {Object} target
 * @param {{add?: boolean, extend?: boolean}} modes
 * @param {Object} shape
 * @returns {Object|null}
 */
export const pick = (selection, target, { add = false, extend = false }, shape) => {
  if (target.kind === 'all' || !selection || selection.kind !== kindOf(target)
    || !(add || extend)) {
    return plain(target);
  }
  if (!extend) {
    return toggle(selection, target);
  }
  const range = span(anchorTarget(selection), target, shape);
  return add ? merge(selection, range) : range;
};

/** @returns {boolean} the cell is drawn selected: a selected row holds all its cells */
export const holds = (selection, row, col) => {
  if (!selection) {
    return false;
  }
  if (selection.kind === 'all') {
    return true;
  }
  if (selection.kind === 'rows') {
    return selection.rows.has(row);
  }
  const columns = selection.cells.get(row);
  return !!columns && columns.has(col);
};

/** @returns {boolean} the row's number is drawn selected */
export const holdsRow = (selection, row) => !!selection
  && (selection.kind === 'all' || (selection.kind === 'rows' && selection.rows.has(row)));

/**
 * Every cell of one column: a selection of cells of every record, sharing one set, the anchor on
 * the first line drawn.
 * @param {Object} shape
 * @param {number} col
 * @returns {Object|null}  null: there are no rows
 */
export const columnCells = (shape, col) => {
  const drawn = drawnOrder(shape.rows, shape.rowCount);
  if (drawn.length === 0) {
    return null;
  }
  const shared = new Set([col]);
  return {
    kind: 'cells',
    cells: new Map(drawn.map(row => [row, shared])),
    anchor: { row: drawn[0], col },
  };
};

/** @returns {boolean} the record holds a selected cell; rows and all hold none */
export const holdsCellIn = (selection, row) => !!selection && selection.kind === 'cells'
  && selection.cells.has(row);

const NO_COLUMNS = new Set();

/**
 * The columns that hold a selected cell. The records of a range share one set, so each distinct
 * set is read once: 10,000 records of a range cost one set's columns.
 * @param {Object|null} selection
 * @returns {ReadonlySet<number>}  empty for rows, all and nothing
 */
export const cellColumns = (selection) => {
  if (!selection || selection.kind !== 'cells') {
    return NO_COLUMNS;
  }
  const found = new Set();
  new Set(selection.cells.values()).forEach(columns => columns.forEach(col => found.add(col)));
  return found;
};

/** @returns {boolean} a right click on the target is inside the selection */
export const covers = (selection, target) => {
  if (!selection) {
    return false;
  }
  if (selection.kind === 'all') {
    return true;
  }
  if (target.kind === 'all') {
    return false;
  }
  return target.kind === 'row'
    ? selection.kind === 'rows' && selection.rows.has(target.row)
    : holds(selection, target.row, target.col);
};

/**
 * The records the selection touches, in the drawn order.
 * @returns {number[]}  all: every record
 */
export const rowsOf = (selection, shape) => {
  if (!selection) {
    return [];
  }
  const drawn = drawnOrder(shape.rows, shape.rowCount);
  if (selection.kind === 'all') {
    return drawn.slice();
  }
  const held = selection.kind === 'rows' ? selection.rows : selection.cells;
  return drawn.filter(row => held.has(row));
};

/** @returns {Object} the Shape of rows drawn in a view and a row order */
export const shapeOf = (view, order, rows) => ({
  columns: view.order, rows: order, rowCount: rows.length,
});

/**
 * The whole records the selection touches, each as tab separated text with its cells in the
 * shown column order, on lines of their own in the drawn order; no header.
 * @param {Object|null} selection
 * @param {{order: number[]}} view
 * @param {number[]|null} order  rowOrder of the same rows
 * @param {Cell[][]} rows
 * @returns {string}
 */
export const rowsText = (selection, view, order, rows) => (
  rowsOf(selection, shapeOf(view, order, rows))
    .map(row => rowText(shownRow(view, rows[row])))
    .join('\n')
);

/**
 * What a copy of the selection writes, the columns in the view's order and the rows in the sort's.
 *   all    the header line and every row as shown
 *   rows   those records, each as one line, no header
 *   cells  each record's selected cells in the shown column order, a record to a line; one cell
 *          alone is its value as it is, several are quoted as rowText quotes them
 * NULL is written NULL everywhere (copyText of cells.js).
 * @param {Object|null} selection
 * @param {{order: number[]}} view
 * @param {number[]|null} order  rowOrder of the same rows
 * @param {Column[]} columns
 * @param {Cell[][]} rows
 * @returns {string|null}  null: nothing is selected
 */
export const selectionText = (selection, view, order, columns, rows) => {
  if (!selection) {
    return null;
  }
  if (selection.kind === 'all') {
    return resultText(shownColumns(view, columns), shownRows(view, rows, order));
  }
  if (selection.kind === 'rows') {
    return rowsText(selection, view, order, rows);
  }
  const lines = rowsOf(selection, shapeOf(view, order, rows)).map(row => (
    view.order.filter(col => selection.cells.get(row).has(col)).map(col => rows[row][col])
  ));
  return lines.length === 1 && lines[0].length === 1
    ? copyText(lines[0][0])
    : lines.map(rowText).join('\n');
};
