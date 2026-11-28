// What the tree shows for each kind of object: order, icon, label, what it opens to. Pure data.
//
// Which dialect HAS which kind is not here: mypd.Catalog says it in every outline
// (Outline.kinds), so the two sides never keep two lists of it. A new kind joins by one entry
// here, its query in the Java mode and its id in the `kinds` of the actions that apply
// (actions.js), and a label in src/lang/ext/sqlConsole.js. Nothing in rows.js or the sidebar
// changes.

/**
 * @typedef {Object} KindInfo
 * @property {import('./model').ObjectKind} id
 * @property {string} icon     an Icon type; ContextMenu and the row both need one
 * @property {string} label    text id of the group label
 * @property {Array<'columns'|'indexes'|'keys'|'triggers'>} opens   the folders of an opened
 *                             object, in this order; [] for an object that does not open
 * @property {'table'|'view'|'routine'|null} details   which Details the object has
 */

/** @type {ReadonlyArray<KindInfo>} in the order the groups are listed */
export const KINDS = Object.freeze([
  {
    id: 'table', icon: 'fa-table', label: 'sqlConsole.catalog.kind.table', opens: ['columns', 'indexes', 'keys', 'triggers'], details: 'table',
  },
  {
    id: 'view', icon: 'icon-shitu', label: 'sqlConsole.catalog.kind.view', opens: ['columns'], details: 'view',
  },
  {
    id: 'procedure', icon: 'fa-cogs', label: 'sqlConsole.catalog.kind.procedure', opens: [], details: 'routine',
  },
  {
    id: 'function', icon: 'fa-code', label: 'sqlConsole.catalog.kind.function', opens: [], details: 'routine',
  },
  {
    id: 'sequence', icon: 'fa-sort-numeric-asc', label: 'sqlConsole.catalog.kind.sequence', opens: [], details: null,
  },
  {
    id: 'trigger', icon: 'fa-bolt', label: 'sqlConsole.catalog.kind.trigger', opens: [], details: null,
  },
  {
    id: 'synonym', icon: 'fa-link', label: 'sqlConsole.catalog.kind.synonym', opens: [], details: null,
  },
].map(Object.freeze));

export const KIND = Object.freeze(Object.fromEntries(KINDS.map(k => [k.id, k])));

/** The folders of an opened table or view, with the icon and the label of each. */
export const FOLDERS = Object.freeze({
  columns: { icon: 'fa-columns', label: 'sqlConsole.catalog.folder.columns' },
  indexes: { icon: 'fa-sort-amount-asc', label: 'sqlConsole.catalog.folder.indexes' },
  keys: { icon: 'fa-key', label: 'sqlConsole.catalog.folder.keys' },
  triggers: { icon: 'fa-bolt', label: 'sqlConsole.catalog.folder.triggers' },
});

export const NODE_ICONS = Object.freeze({
  database: 'fa-database',
  schema: 'fa-folder-o',
  group: 'fa-folder-o',
  groupOpen: 'fa-folder-open-o',
  column: 'fa-circle-thin',
  primaryColumn: 'fa-key',
  foreignColumn: 'fa-share',
  index: 'fa-sort-amount-asc',
  primaryKey: 'fa-key',
  foreignKey: 'fa-share',
  loading: 'fa-spinner fa-spin',
  failed: 'fa-exclamation-circle',
});
