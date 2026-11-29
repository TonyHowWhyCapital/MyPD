// The drag of table names from the model tree and from the database tree: what travels with it
// and how it is read back. Pure, apart from the DataTransfer it is handed. The trees
// (components/menu, the catalog tree) write, the query tab reads; this file is the only place
// that knows the format.
//
//   {names: ['Orders']}                                     the model tree
//   {names: ['sales.Orders'], objects: [{parts: ['sales', 'Orders'],
//     style: {dialect: 'postgresql', fold: 'lower', quote: '"'}}]}      the database tree
//   {connKey, database, tables: [{schema, name}]}   a second type, beside the one above and only
//     for a row of a table: where the model tree makes a table of it
//
// `objects` rides beside `names`: a reader that does not know it still gets a plain name per
// object. The style travels because it belongs to the database the drag came from, and the tab's
// connection may change between dragstart and drop.
//
// The drag carries one type of its own and no text/plain on purpose. A text input, the entity
// editor and every other ace editor accept text/plain by themselves; a type of our own is
// accepted only by a handler that asks for it, which only the query tab has.

export const TABLE_DRAG_TYPE = 'application/x-mypd-table-names';
export const CATALOG_TABLES_TYPE = 'application/x-mypd-catalog-tables';

// A drop never writes more than this: a selection of the whole model would freeze the editor
export const MAX_NAMES = 500;
// A physical name, schema included, is far shorter than this on every database
const MAX_NAME_LENGTH = 512;
// schema.table, or catalog.schema.table
const MAX_PARTS = 3;
const DIALECTS = ['mssql', 'mysql', 'postgresql', 'oracle', 'sqlite', 'generic'];
const FOLDS = ['upper', 'lower', 'none'];
const QUOTES = ['"', '`', '['];
// The most text a drag is read from. The writer cuts what it carries to fit, so a drag too large
// is its first names and not nothing.
const MAX_TEXT = 1e6;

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

const isPart = part => typeof part === 'string' && part !== '' && part.length <= MAX_NAME_LENGTH;

// the one check of the database name, on the way out and on the way in
const wellFormed = object => !!object && Array.isArray(object.parts)
  && object.parts.length >= 1 && object.parts.length <= MAX_PARTS && object.parts.every(isPart)
  && !!object.style && DIALECTS.includes(object.style.dialect)
  && FOLDS.includes(object.style.fold) && QUOTES.includes(object.style.quote);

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
 * A drag of names read from the database (objects or columns of the catalog tree). Only what
 * readTableDrag takes is written: at most MAX_NAMES objects, parts that fit.
 * @param {DataTransfer} dataTransfer
 * @param {Array<{parts: string[], style: import('./sqlconsole/catalog/model').NameStyle}>} objects
 *   non-empty
 */
export const writeCatalogDrag = (dataTransfer, objects) => {
  // each object is written twice: as itself and as its name for the readers that know no objects
  let size = 100;
  const taken = objects.filter(wellFormed).slice(0, MAX_NAMES).filter((object) => {
    size += 2 * JSON.stringify(object).length;
    return size <= MAX_TEXT;
  });
  dataTransfer.effectAllowed = 'copy';
  dataTransfer.setData(TABLE_DRAG_TYPE, JSON.stringify({
    names: taken.map(o => o.parts.join('.')).filter(name => name.length <= MAX_NAME_LENGTH),
    objects: taken.map(o => ({ parts: o.parts, style: o.style })),
  }));
};

const isText = value => typeof value === 'string' && value.length <= MAX_NAME_LENGTH;

/**
 * The tables of the database tree a drop on the model tree makes tables of. Written beside the
 * names, for a row of a table only: a view, a routine or a column makes no table.
 * @param {DataTransfer} dataTransfer
 * @param {{connKey: string, database: string, tables: Array<{schema: string|null, name: string}>}} drag
 *   non-empty `tables`
 */
export const writeCatalogTables = (dataTransfer, { connKey, database, tables }) => {
  dataTransfer.setData(CATALOG_TABLES_TYPE, JSON.stringify({
    connKey,
    database,
    tables: tables.filter(t => isText(t.name)).slice(0, MAX_NAMES)
      .map(t => ({ schema: isText(t.schema) ? t.schema : null, name: t.name })),
  }));
};

/**
 * Writes the tables among dragged rows of the database tree: only an object of kind table makes
 * one. A view, a routine, a column and every other row are left out.
 * @param {DataTransfer} dataTransfer
 * @param {Array<{type: string, object?: {ref: {kind: string, schema: string|null, name: string}}}>} nodes
 * @param {{connKey: string, database: string}} target
 * @returns {boolean} true when the drag now carries a table
 */
export const writeCatalogRowTables = (dataTransfer, nodes, { connKey, database }) => {
  const tables = nodes
    .filter(node => node.type === 'object' && node.object.ref.kind === 'table')
    .map(({ object: { ref: { schema, name } } }) => ({ schema, name }));
  if (tables.length === 0) {
    return false;
  }
  writeCatalogTables(dataTransfer, { connKey, database, tables });
  return true;
};

/**
 * True for a drag of tables of the database tree. Readable during dragover, when only the
 * types of a drag are shown.
 * @param {DataTransfer | null | undefined} dataTransfer
 */
export const isCatalogTablesDrag = dataTransfer => !!dataTransfer
  && Array.prototype.includes.call(dataTransfer.types || [], CATALOG_TABLES_TYPE);

/**
 * The tables of a dropped drag, or null for anything that is not a well-formed one (no
 * connection, no table, a name that is no text), so a drop handler never throws on foreign
 * data. At most MAX_NAMES tables are read.
 * @param {DataTransfer} dataTransfer
 * @returns {{connKey: string, database: string, tables: Array<{schema: string|null, name: string}>} | null}
 */
export const readCatalogTablesDrag = (dataTransfer) => {
  try {
    const text = dataTransfer.getData(CATALOG_TABLES_TYPE);
    if (typeof text !== 'string' || text.length > MAX_TEXT) {
      return null;
    }
    const { connKey, database, tables } = JSON.parse(text);
    if (!isText(connKey) || connKey === '' || !isText(database) || !Array.isArray(tables)) {
      return null;
    }
    const taken = tables.filter(t => !!t && isText(t.name) && t.name !== '')
      .slice(0, MAX_NAMES)
      .map(t => ({ schema: isText(t.schema) && t.schema !== '' ? t.schema : null, name: t.name }));
    return taken.length > 0 ? { connKey, database, tables: taken } : null;
  } catch (e) {
    return null;
  }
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
 * handler never throws on foreign data. At most MAX_NAMES are read.
 *   - `objects` is a list: one database name per object that is well formed (1 to MAX_PARTS
 *     parts of at most MAX_NAME_LENGTH characters, a known dialect, fold and quote). An object
 *     that fails is left out and `names` does not stand in for it: it would be written by the
 *     model's rule, which folds.
 *   - else `names`: one model name each, left out when it is no text, is empty or is too long.
 * @param {DataTransfer} dataTransfer
 * @returns {import('./sqlconsole/names').NameRef[]}
 */
export const readTableDrag = (dataTransfer) => {
  try {
    const text = dataTransfer.getData(TABLE_DRAG_TYPE);
    if (typeof text !== 'string' || text.length > MAX_TEXT) {
      return [];
    }
    const { names, objects } = JSON.parse(text);
    if (Array.isArray(objects)) {
      return objects.filter(wellFormed).slice(0, MAX_NAMES).map(({ parts, style }) => ({
        source: 'database',
        parts: parts.slice(),
        style: { dialect: style.dialect, fold: style.fold, quote: style.quote },
      }));
    }
    return (Array.isArray(names) ? names : [])
      .filter(name => typeof name === 'string' && name.trim() && name.length <= MAX_NAME_LENGTH)
      .slice(0, MAX_NAMES)
      .map(name => ({ source: 'model', name: name.trim() }));
  } catch (e) {
    return [];
  }
};
