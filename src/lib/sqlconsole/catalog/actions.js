// What can be done from a row: one table, and the menu, the double click and the keys read it.
// Pure. An action does nothing itself: `effect` returns an Effect (data), and the sidebar has one
// interpreter for them (CatalogSidebar's perform). So the table is tested in node, and the only
// code that touches the tab is that interpreter.
//
// A new action joins with one entry here and its label `sqlConsole.catalog.action.<id>`. A new
// kind joins by being named in the `kinds` of the actions that apply. Nothing branches on the
// kind elsewhere.
//
// Nothing here can change the database (the product's decision 6): the only `run` effect is
// first rows, a SELECT. Generated statements are `insertStatement` effects; the user runs them,
// through the question that exists for dangerous ones.

import { catalogName } from './catalog_name';
import { reachParts } from './model';
import { firstRowsSql } from './statements';

/**
 * What an action is offered on: the kind of an object row, `column`, or one of the rows that
 * hold objects. Folders, indexes, keys and notes have no actions.
 * @typedef {'table'|'view'|'procedure'|'function'|'trigger'|'sequence'|'synonym'|'column'
 *   |'schema'|'group'|'database'} Target
 */

/**
 * What the sidebar has to hand when it asks the table.
 * @typedef {Object} ActionContext
 * @property {boolean} idle                       the tab's run is idle (not runButton: it reads
 *                                                'run' while the question waits)
 * @property {import('./model').Outline} outline  ready: actions exist only on loaded rows
 */

/**
 * What an action asks the sidebar to do.
 * @typedef {{type: 'run', sql: string, subject: import('./model').ObjectRef}
 *   | {type: 'insertName', parts: string[], style: import('./model').NameStyle}
 *   | {type: 'copy', text: string}
 *   | {type: 'source', ref: import('./model').ObjectRef}
 *   | {type: 'insertStatement', form: import('./statements').Form, ref: import('./model').ObjectRef}
 *   | {type: 'ask', request: import('./store').Request}} Effect
 *   copy writes the name as it is written in SQL (catalogName), which is what a person pastes
 *   into a query. insertStatement needs the details of the object (columns, keys, parameters):
 *   the interpreter asks for them, waits, and then writes the statement at the cursor.
 */

/**
 * @typedef {Object} Action
 * @property {string} id
 * @property {string} icon
 * @property {ReadonlyArray<Target>} kinds     where it is offered
 * @property {ReadonlyArray<Target>} [primary] where it is what a double click and Enter do (at
 *                                             most one action for each target)
 * @property {(ctx: ActionContext) => null | 'busy'} blocked   why it cannot run now
 * @property {(node: import('./rows').TreeNode, ctx: ActionContext) => Effect} effect
 */

const OBJECTS = ['table', 'view', 'procedure', 'function', 'trigger', 'sequence', 'synonym'];
const ROUTINES = ['procedure', 'function'];
const HAS_SOURCE = ROUTINES;
const HAS_DEFINITION = ['table', 'view', 'trigger', 'sequence', 'synonym'];
const never = () => null;
const whenIdle = ctx => (ctx.idle ? null : 'busy');

// the parts that name a node: a column by itself, an object as a person reaches it
const partsOf = (node, ctx) => (node.type === 'column'
  ? [node.column.name] : reachParts(node.object.ref, ctx.outline.currentSchema));

/** @type {ReadonlyArray<Action>} in menu order */
export const ACTIONS = Object.freeze([
  {
    id: 'firstRows',
    icon: 'fa-table',
    kinds: ['table', 'view'],
    primary: ['table', 'view'],
    blocked: whenIdle,
    effect: (node, ctx) => ({
      type: 'run', sql: firstRowsSql(node.object.ref, ctx.outline), subject: node.object.ref,
    }),
  },
  {
    id: 'showSource',
    icon: 'fa-file-code-o',
    kinds: HAS_SOURCE,
    primary: HAS_SOURCE,
    blocked: never,
    effect: node => ({ type: 'source', ref: node.object.ref }),
  },
  {
    id: 'showDefinition',
    icon: 'fa-file-code-o',
    kinds: HAS_DEFINITION,
    primary: ['trigger', 'sequence', 'synonym'],
    blocked: never,
    effect: node => ({ type: 'source', ref: node.object.ref }),
  },
  {
    id: 'statement.call',
    icon: 'fa-play-circle-o',
    kinds: ROUTINES,
    blocked: never,
    effect: node => ({ type: 'insertStatement', form: 'call', ref: node.object.ref }),
  },
  {
    id: 'insertName',
    icon: 'fa-i-cursor',
    kinds: [...OBJECTS, 'column'],
    primary: ['column'],
    blocked: never,
    effect: (node, ctx) => ({
      type: 'insertName', parts: partsOf(node, ctx), style: ctx.outline.style,
    }),
  },
  ...['select', 'insert', 'update', 'delete'].map(form => ({
    id: `statement.${form}`,
    icon: 'fa-pencil-square-o',
    kinds: form === 'select' ? ['table', 'view'] : ['table'],
    blocked: never,
    effect: node => ({ type: 'insertStatement', form, ref: node.object.ref }),
  })),
  {
    id: 'copyName',
    icon: 'fa-copy',
    kinds: [...OBJECTS, 'column'],
    blocked: never,
    effect: (node, ctx) => ({
      type: 'copy', text: catalogName(partsOf(node, ctx), ctx.outline.style),
    }),
  },
  {
    id: 'refreshObject',
    icon: 'fa-refresh',
    kinds: ['table', 'view'],
    blocked: never,
    effect: node => ({ type: 'ask', request: { type: 'refreshObject', ref: node.object.ref } }),
  },
  {
    id: 'refresh',
    icon: 'fa-refresh',
    kinds: ['schema', 'group', 'database'],
    blocked: never,
    effect: () => ({ type: 'ask', request: { type: 'refresh' } }),
  },
]);

/**
 * What kind of row a node is for the table: the kind of its object, `column`, the node's own type
 * for the rows that hold objects, or null for a row with no actions.
 * @param {import('./rows').TreeNode} node
 * @returns {Target | null}
 */
export const targetOfNode = (node) => {
  if (node.type === 'object') {
    return node.object.ref.kind;
  }
  return ['column', 'schema', 'group', 'database'].includes(node.type) ? node.type : null;
};

/**
 * The menu of a row: for each item its action's id, icon and the reason it cannot be used now.
 * A blocked action stays in the menu (it does not jump around while a run goes on) and says why
 * when clicked: ContextMenu has no disabled items, only a style.
 * @param {import('./rows').Row} row
 * @param {ActionContext} ctx
 * @returns {Array<{key: string, icon: string, blocked: null | 'busy'}>}
 */
export const menuFor = (row, ctx) => {
  const target = targetOfNode(row.node);
  return ACTIONS.filter(action => target && action.kinds.includes(target))
    .map(action => ({ key: action.id, icon: action.icon, blocked: action.blocked(ctx) }));
};

/**
 * The action of a double click or Enter on `row`, or null: the row opens or closes instead.
 * @param {import('./rows').Row} row
 * @returns {Action | null}
 */
export const primaryAction = (row) => {
  const target = targetOfNode(row.node);
  return (target && ACTIONS.find(action => (action.primary || []).includes(target))) || null;
};

/** @param {string} id @returns {Action | undefined} */
export const actionById = id => ACTIONS.find(action => action.id === id);
