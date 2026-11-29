// Where on the model tree a table of the database tree may be dropped, and what the drop means.
// Pure: the tree (components/menu) asks while a drag is over a row, the main page acts on the
// answer. The ids are the ones main/index.js builds the tree with: in the plain tree the
// 資料表 node is 'entities'; in subject-area mode a group node carries the id of its view group
// and its 資料表 node `${group.defKey}${separator}entities`, and every row under a group has
// that group's id as its parent key. The bucket of tables in no group is '__ungroup'.
import { separator } from '../../profile';

export const UNGROUP = '__ungroup';

/**
 * Whether a row of the model tree takes a dropped table, and into which subject area.
 *   - a 資料表 node, a table row, a group row: they take it
 *   - the group is the view group of that row; null in the plain tree and for '__ungroup'
 *   - any other row (views, diagrams, dictionaries, glossary, the group's other lists, ...): null
 * @param {{id: string, type: string}} menu   the row
 * @param {string|null} parentKey             the parent key the tree gives the row
 * @param {string} groupType                  'modalGroup' for the subject-area tree
 * @returns {{group: string|null} | null}
 */
export const tableDropGroup = (menu, parentKey, groupType) => {
  const grouped = groupType === 'modalGroup';
  const groupOf = id => (grouped && id && id !== UNGROUP ? id : null);
  switch (menu && menu.type) {
    case 'entities':
    case 'entity':
      return { group: groupOf(parentKey) };
    case 'groups':
      return grouped ? { group: groupOf(menu.id) } : null;
    default:
      return null;
  }
};

/**
 * The nodes to open, outer first, so that the table dropped on `menu` is in sight: the group
 * and the 資料表 node of the target. A node is the id the tree opens it by and the id of the node
 * above it ('' for a root); the tree knows the node by `${key}${separator}${under}`.
 * A table row is in sight already, its 資料表 node being open.
 * @param {{id: string, defKey: string, type: string}} menu
 * @param {Array<{id: string}>} parentMenus   the rows above `menu`, the root first
 * @returns {Array<{key: string, under: string}>}
 */
export const tableDropExpand = (menu, parentMenus = []) => {
  if (menu.type === 'groups') {
    return [{ key: menu.id, under: '' }, { key: `${menu.defKey}${separator}entities`, under: menu.id }];
  }
  return menu.type === 'entities' ? [{ key: menu.id, under: parentMenus[0]?.id || '' }] : [];
};

const lower = text => `${text === undefined || text === null ? '' : text}`.toLowerCase();

/**
 * How the names of dropped tables stand with the project, as the dialog of a new table checks
 * them: a code is taken by a table or a view whatever its case.
 *   - updating: a table of that name exists, the drop reads it again
 *   - taken: only a view has that name, the model keeps a table and a view apart by name
 * @param {{entities?: Array<{defKey: string}>, views?: Array<{defKey: string}>}} dataSource
 * @param {string[]} names
 * @returns {{updating: string[], taken: string[]}}
 */
export const dropNames = (dataSource, names) => {
  const entities = new Set((dataSource?.entities || []).map(e => lower(e.defKey)));
  const views = new Set((dataSource?.views || []).map(v => lower(v.defKey)));
  return {
    updating: names.filter(n => entities.has(lower(n))),
    taken: names.filter(n => !entities.has(lower(n)) && views.has(lower(n))),
  };
};

/**
 * The names the engine returned no table for, ignoring case.
 * @param {string[]} names
 * @param {Array<{defKey: string}>} entities
 * @returns {string[]}
 */
export const missingNames = (names, entities) => {
  const got = new Set(entities.map(e => lower(e.defKey)));
  return names.filter(n => !got.has(lower(n)));
};
