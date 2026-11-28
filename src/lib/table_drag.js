// The drag of table names from the model tree: what travels with it and how it is read back.
// Pure, apart from the DataTransfer it is handed. The tree (components/menu) writes, the query
// tab reads; this file is the only place that knows the format.
//
// The drag carries one type of its own and no text/plain on purpose. A text input, the entity
// editor and every other ace editor accept text/plain by themselves; a type of our own is
// accepted only by a handler that asks for it, which only the query tab has.

export const TABLE_DRAG_TYPE = 'application/x-mypd-table-names';

// A drop never writes more than this: a selection of the whole model would freeze the editor
export const MAX_NAMES = 500;
// A physical name, schema included, is far shorter than this on every database
const MAX_NAME_LENGTH = 512;

/**
 * @typedef {Object} TreeNode   a node of the model tree as main/index.js builds it
 * @property {string} id
 * @property {string} type      'entity' | 'view' | 'logicEntity' | folder and group types...
 * @property {string} [defKey]  the physical name on table and view nodes
 * @property {TreeNode[]} [children]
 */

/** @typedef {{key: string, type: string, parentKey?: string}} Selected   Menu's selection */

const isNamed = node => node.type === 'entity' || node.type === 'view';

const nameOf = node => (isNamed(node) && typeof node.defKey === 'string' ? node.defKey.trim() : '');

/**
 * The physical names a drag of `row` carries.
 *   - `row` is not a table or view, or has no name: []
 *   - `row` is not in the selection: its own name (dragging a row does not select it)
 *   - else every selected table and view, in the order a depth-first walk of `tree` meets them,
 *     each id once (in group mode a table sits in several groups)
 * Logic entities in the selection are left out: they exist in no database.
 * Cost: one walk of the tree, O(nodes), and only for a row that is selected.
 * @param {TreeNode[]} tree
 * @param {Selected[]} selected
 * @param {TreeNode} row
 * @returns {string[]}
 */
export const tableDragNames = (tree, selected, row) => {
  const own = nameOf(row);
  if (!own || !selected.some(s => s.key === row.id)) {
    return own ? [own] : [];
  }
  const wanted = new Set(selected.map(s => s.key));
  const seen = new Set();
  const names = [];
  const walk = (nodes) => {
    nodes.forEach((node) => {
      if (isNamed(node) && wanted.has(node.id) && !seen.has(node.id) && nameOf(node)) {
        seen.add(node.id);
        names.push(nameOf(node));
      }
      node.children && walk(node.children);
    });
  };
  walk(tree);
  return names.length > 0 ? names : [own];
};

/**
 * Only what readTableDrag takes is written, so a selection too large to carry arrives as its
 * first MAX_NAMES names and not as nothing.
 * @param {DataTransfer} dataTransfer
 * @param {string[]} names   non-empty
 */
export const writeTableDrag = (dataTransfer, names) => {
  // the tab copies the names in, so the drag shows a copy and not a move
  dataTransfer.effectAllowed = 'copy';
  dataTransfer.setData(TABLE_DRAG_TYPE, JSON.stringify({
    names: names.filter(name => name.length <= MAX_NAME_LENGTH).slice(0, MAX_NAMES),
  }));
};

/**
 * True for a drag of table names. Readable during dragenter and dragover, when the browser
 * shows the types of a drag but not its data.
 * @param {DataTransfer | null | undefined} dataTransfer
 */
export const isTableDrag = dataTransfer => !!dataTransfer
  && Array.prototype.includes.call(dataTransfer.types || [], TABLE_DRAG_TYPE);

/**
 * The names of a dropped drag; [] for anything that is not a well-formed table drag, so a drop
 * handler never throws on foreign data. Entries that are no text, are empty or are too long are
 * left out, and at most MAX_NAMES are read.
 * @param {DataTransfer} dataTransfer
 * @returns {string[]}
 */
export const readTableDrag = (dataTransfer) => {
  try {
    const text = dataTransfer.getData(TABLE_DRAG_TYPE);
    if (typeof text !== 'string' || text.length > MAX_NAMES * (MAX_NAME_LENGTH + 4) + 32) {
      return [];
    }
    const { names } = JSON.parse(text);
    return (Array.isArray(names) ? names : [])
      .filter(name => typeof name === 'string' && name.trim() && name.length <= MAX_NAME_LENGTH)
      .slice(0, MAX_NAMES)
      .map(name => name.trim());
  } catch (e) {
    return [];
  }
};
