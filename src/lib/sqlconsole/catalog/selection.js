// The selection of the database tree: the row the keys move from (`cursor`), the row a Shift
// range starts from (`anchor`), and the rows that are picked (`ids`). Pure. A plain click picks
// one row, Cmd or Ctrl adds or takes away one, Shift picks the rows between the anchor and the
// row, in the order they are shown.
//
// The ids are kept as they were picked: a row that the search or a fold hid stays picked, and
// what a drag carries is read against the rows that are shown then (pickedRows).

/**
 * @typedef {Object} Selection
 * @property {string|null} cursor
 * @property {string|null} anchor
 * @property {Set<string>} ids
 */

/** @type {Selection} */
export const NONE = { cursor: null, anchor: null, ids: new Set() };

/** @returns {Selection} */
export const only = id => ({ cursor: id, anchor: id, ids: new Set([id]) });

// the ids of the rows from `from` to `to`, both in, in the order shown; [to] when `from` is gone
const between = (rows, from, to) => {
  const ids = rows.map(r => r.id);
  const a = ids.indexOf(from);
  const b = ids.indexOf(to);
  if (a < 0 || b < 0) {
    return [to];
  }
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
};

/**
 * The selection after a click on `id`, or a key that moved to it.
 * @param {Selection} selection
 * @param {Array<{id: string}>} rows    the rows shown, in order
 * @param {string} id
 * @param {{toggle?: boolean, range?: boolean}} [how]   Cmd or Ctrl; Shift
 * @returns {Selection}
 */
export const pick = (selection, rows, id, how = {}) => {
  if (how.range) {
    const anchor = selection.anchor === null ? id : selection.anchor;
    return { cursor: id, anchor, ids: new Set(between(rows, anchor, id)) };
  }
  if (how.toggle) {
    const ids = new Set(selection.ids);
    ids.has(id) ? ids.delete(id) : ids.add(id);
    return { cursor: id, anchor: id, ids };
  }
  return only(id);
};

/**
 * The selection a context menu opens on: the picked rows when `id` is one of them, else `id`.
 * @param {Selection} selection
 * @param {string} id
 * @returns {Selection}
 */
export const pointAt = (selection, id) => (selection.ids.has(id)
  ? { ...selection, cursor: id } : only(id));

/**
 * The rows a drag of `row` carries: every picked row that is shown, in the order shown, when
 * `row` is picked; else `row` alone (dragging a row that is not picked does not pick it).
 * @template {{id: string}} R
 * @param {Selection} selection
 * @param {R[]} rows
 * @param {R} row
 * @returns {R[]}
 */
export const pickedRows = (selection, rows, row) => (selection.ids.has(row.id)
  ? rows.filter(r => selection.ids.has(r.id)) : [row]);
