// The catalog as the flat list of rows the tree draws. Pure. The pattern of the project
// explorer's rows.js (typed nodes, an expanded set, note rows for what is not ready), written for
// catalog nodes.
//
// Cost: one pass over the OPEN part of the tree. A closed group of 10 000 tables is one row. With
// a search, one pass over the objects of loaded schemas (CatalogObject.fold is made at parse, so
// a pass is `includes` on short strings). The sidebar keeps the result for the same view, the same
// open set and the same query, so a render that changes none of them, a keystroke in the editor
// among them, costs nothing.
//
// A row that waits for something says what: its note carries the request that loads it (`ask`)
// or starts it again (`retry`). What the sidebar asks the store for is therefore exactly what the
// rows wait for (asksOf), so an open node, a refresh, a remount and a switch of target all come
// out of one rule, and a node nobody opened costs no call.

import { FOLDERS, KIND } from './kinds';
import { objectId, schemaKey } from './model';

const SEP = '\u0000';
const DB = 'db';

/**
 * What a row stands for. Discriminated by `type`; ids come from nodeId only. An `object` under a
 * table's trigger folder carries `under`, the id of that folder, so it has an id of its own.
 * @typedef {{type: 'database'}
 *   | {type: 'schema', schema: string|null}
 *   | {type: 'group', schema: string|null, kind: import('./model').ObjectKind}
 *   | {type: 'object', object: import('./model').CatalogObject, under?: string}
 *   | {type: 'folder', owner: import('./model').ObjectRef,
 *       folder: 'columns'|'indexes'|'keys'|'triggers'}
 *   | {type: 'column', owner: import('./model').ObjectRef, column: import('./model').Column}
 *   | {type: 'index', owner: import('./model').ObjectRef, index: import('./model').Index}
 *   | {type: 'key', owner: import('./model').ObjectRef, key: import('./model').Key}
 *   | {type: 'note', owner: string, note: Note}} TreeNode
 */

/**
 * A row in place of contents that are not there. `ask` is the request that loads them, `retry`
 * the one a click sends again after a failure, `cancel` the lane a click stops.
 * @typedef {{state: 'loading', ask: import('./store').Request, cancel: 'outline'|'details'}
 *   | {state: 'failed', failure: import('./model').Failure, retry: import('./store').Request}
 *   | {state: 'empty'}
 *   | {state: 'truncated', shown: number}
 *   | {state: 'unsearched'}} Note   unsearched: a schema not loaded while a search is on
 */

/**
 * @typedef {Object} Row
 * @property {string} id            nodeId(node); React key and the key of the open set
 * @property {TreeNode} node
 * @property {number} level
 * @property {boolean} expandable
 * @property {boolean} expanded
 * @property {string} label         a name as stored, or '' where `labelId` says it
 * @property {string} [labelId]     text id of a group or a folder
 * @property {string} [count]       groups: `12`, or `3/120` while searching, `!` when it failed
 * @property {[number, number]} [match]   the found part of `label`
 * @property {string} [detail]      column type, index columns, a comment: text that is data
 * @property {Array<'notNull'|'unique'>} [flags]   marks the tree says in words
 */

const IDS = {
  database: () => DB,
  schema: node => `s${SEP}${schemaKey(node.schema)}`,
  group: node => `g${SEP}${schemaKey(node.schema)}${SEP}${node.kind}`,
  object: node => (node.under ? `u${SEP}${node.under}${SEP}${node.object.id}` : node.object.id),
  folder: node => `f${SEP}${objectId(node.owner)}${SEP}${node.folder}`,
  column: node => `c${SEP}${objectId(node.owner)}${SEP}${node.column.name}`,
  index: node => `i${SEP}${objectId(node.owner)}${SEP}${node.index.name}`,
  key: node => `k${SEP}${objectId(node.owner)}${SEP}${node.key.type}${SEP}${node.key.name}${SEP}${
    node.key.columns.join(',')}`,
  note: node => `n${SEP}${node.owner}`,
};

/**
 * @param {TreeNode} node
 * @returns {string}
 */
export const nodeId = node => IDS[node.type](node);

/**
 * What is open before the user opened anything: the database, the schema the connection works
 * in and its tables. Used when the sidebar has no open set of its own for the target yet.
 * @param {import('./model').Outline} outline
 * @returns {ReadonlySet<string>}
 */
export const initialExpanded = (outline) => {
  const open = new Set([DB]);
  const head = outline.schemas.find(h => h.current) || outline.schemas[0];
  if (head) {
    head.name !== null && open.add(nodeId({ type: 'schema', schema: head.name }));
    open.add(nodeId({ type: 'group', schema: head.name, kind: 'table' }));
  }
  return open;
};

const row = (node, level, fields = {}) => ({
  id: nodeId(node), node, level, expandable: false, expanded: false, label: '', ...fields,
});

const noteRow = (owner, level, note) => row({ type: 'note', owner, note }, level);

// The note of a load that is not ready, or null when it is. `ask` starts it, `retry` starts it
// again, `cancel` is the lane a click stops.
const loadNote = (owner, level, load, ask, cancel) => {
  if (load.status === 'ready') {
    return null;
  }
  return noteRow(owner, level, load.status === 'failed'
    ? { state: 'failed', failure: load.failure, retry: { type: 'retry', request: ask } }
    : { state: 'loading', ask, cancel });
};

// Where each folder of an opened table or view finds its rows. Columns come with the outline on
// a database of ordinary size; a Details answer, when there is one, replaces them. Everything
// else needs Details. Triggers are a lookup in the schema: they cost no call.
const fromDetails = pick => (ctx, contents, object) => {
  const load = ctx.view.details.get(object.id);
  return load && load.status === 'ready' ? { status: 'ready', value: pick(load.value) }
    : (load || { status: 'idle' });
};
const FOLDER_SOURCE = {
  columns: (ctx, contents, object) => {
    const load = ctx.view.details.get(object.id);
    if (load && load.status === 'ready') {
      return { status: 'ready', value: load.value.columns };
    }
    const own = contents.columns && contents.columns.get(object.id);
    return own ? { status: 'ready', value: own } : (load || { status: 'idle' });
  },
  indexes: fromDetails(details => details.indexes || []),
  keys: fromDetails(details => details.keys || []),
  triggers: (ctx, contents, object) => ({
    status: 'ready', value: contents.triggersOf.get(object.ref.name) || [],
  }),
};

// the table a foreign key points at, with its schema (on MySQL its database) when that is not
// the one of the table the key is on: the same name there is another table
const farName = (there, owner) => (there.schema && there.schema !== owner.schema
  ? `${there.schema}.${there.name}` : there.name);

const ITEM_ROWS = {
  columns: (owner, column, level) => row({ type: 'column', owner, column }, level, {
    label: column.name,
    detail: column.type,
    flags: column.nullable ? [] : ['notNull'],
  }),
  indexes: (owner, index, level) => row({ type: 'index', owner, index }, level, {
    label: index.name, detail: index.columns.join(', '), flags: index.unique ? ['unique'] : [],
  }),
  keys: (owner, key, level) => row({ type: 'key', owner, key }, level, {
    label: key.name,
    // a key the database gave no name (SQLite names no foreign key) is called by what it is
    ...(key.name ? {} : { labelId: `sqlConsole.catalog.key.${key.type}` }),
    detail: key.references
      ? `${key.columns.join(', ')} → ${farName(key.references.table, owner)} (${
        key.references.columns.join(', ')})`
      : key.columns.join(', '),
  }),
  triggers: (owner, object, level, under) => row({ type: 'object', object, under }, level, {
    label: object.ref.name, detail: object.comment,
  }),
};

const folderRows = (ctx, contents, object, folder, level) => {
  const id = nodeId({ type: 'folder', owner: object.ref, folder });
  const open = ctx.expanded.has(id);
  const head = row({ type: 'folder', owner: object.ref, folder }, level, {
    labelId: FOLDERS[folder].label, expandable: true, expanded: open,
  });
  if (!open) {
    return [head];
  }
  const source = FOLDER_SOURCE[folder](ctx, contents, object);
  const note = loadNote(id, level + 1, source, { type: 'details', ref: object.ref }, 'details');
  if (note) {
    return [head, note];
  }
  return source.value.length === 0
    ? [head, noteRow(id, level + 1, { state: 'empty' })]
    : [head].concat(source.value.map(item => ITEM_ROWS[folder](object.ref, item, level + 1, id)));
};

// the part of a name the search found, when lower-casing kept its length
const matchOf = (object, q) => {
  const at = q && object.fold.length === object.ref.name.length ? object.fold.indexOf(q) : -1;
  return at < 0 ? undefined : [at, at + q.length];
};

const objectRows = (ctx, contents, object, level, q) => {
  const folders = KIND[object.ref.kind].opens
    .filter(folder => folder !== 'triggers' || ctx.outline.kinds.includes('trigger'));
  const open = folders.length > 0 && ctx.expanded.has(object.id);
  const head = row({ type: 'object', object }, level, {
    label: object.ref.name,
    match: matchOf(object, q),
    detail: object.ref.parent || object.comment,
    expandable: folders.length > 0,
    expanded: open,
  });
  return open
    ? [head].concat(...folders.map(folder => folderRows(ctx, contents, object, folder, level + 1)))
    : [head];
};

const groupRows = (ctx, contents, schema, { kind, state }, level, q) => {
  const node = { type: 'group', schema, kind };
  const id = nodeId(node);
  if (state.status === 'failed') {
    if (q) {
      return [];
    }
    const open = ctx.expanded.has(id);
    return [row(node, level, {
      labelId: KIND[kind].label, count: '!', expandable: true, expanded: open,
    })].concat(open ? [noteRow(id, level + 1, {
      state: 'failed', failure: state.failure, retry: { type: 'refresh' },
    })] : []);
  }
  const all = state.objects;
  const shown = q ? all.filter(object => object.fold.includes(q)) : all;
  if (q && shown.length === 0) {
    return [];
  }
  const open = q ? true : ctx.expanded.has(id);
  const head = row(node, level, {
    labelId: KIND[kind].label,
    count: q ? `${shown.length}/${all.length}` : `${all.length}`,
    expandable: true,
    expanded: open,
  });
  if (!open) {
    return [head];
  }
  if (shown.length === 0) {
    return [head, noteRow(id, level + 1, { state: 'empty' })];
  }
  const body = shown.map(object => objectRows(ctx, contents, object, level + 1, q));
  const tail = state.truncated
    ? [noteRow(id, level + 1, { state: 'truncated', shown: all.length })] : [];
  return [head].concat(...body, tail);
};

const schemaRows = (ctx, head, level, q) => {
  const key = schemaKey(head.name);
  const node = { type: 'schema', schema: head.name };
  const id = nodeId(node);
  const loaded = ctx.view.schemas.get(key) || { status: 'idle' };
  const groupLevel = head.name === null ? level : level + 1;
  const inside = [];
  if (loaded.status === 'ready') {
    loaded.value.groups.forEach(group => inside.push(
      ...groupRows(ctx, loaded.value, head.name, group, groupLevel, q)));
  }
  if (head.name === null) {
    // no schema level: the groups stand where the schema would; a failure of the whole read
    // came with the outline and is the outline's
    const note = loadNote(id, groupLevel, loaded, { type: 'schema', schema: null }, 'outline');
    return note ? [note] : inside;
  }
  if (q && loaded.status === 'ready' && inside.length === 0) {
    return [];
  }
  const open = q ? true : ctx.expanded.has(id);
  const top = row(node, level, { label: head.name, expandable: true, expanded: open });
  if (!open) {
    return [top];
  }
  if (loaded.status !== 'ready') {
    const note = q ? noteRow(id, groupLevel, { state: 'unsearched' })
      : loadNote(id, groupLevel, loaded, { type: 'schema', schema: head.name }, 'outline');
    return [top, note];
  }
  return [top].concat(inside);
};

/**
 * @param {Object} input
 * @param {import('./store').CatalogView} input.view
 * @param {ReadonlySet<string>} input.expanded
 * @param {string} input.query     as typed; '' = no search. Trimmed and lower-cased here
 * @returns {Row[]}
 */
export const visibleRows = ({ view, expanded, query }) => {
  const q = query.trim().toLowerCase();
  const { title } = view.target;
  const label = (view.outline.status === 'ready' && view.outline.value.database)
    || title.database || title.conn;
  const open = !!q || expanded.has(DB);
  const top = row({ type: 'database' }, 0, { label, expandable: true, expanded: open });
  if (!open) {
    return [top];
  }
  const note = loadNote(DB, 1, view.outline, { type: 'outline' }, 'outline');
  if (note) {
    return [top, note];
  }
  const ctx = {
    view, expanded, outline: view.outline.value,
  };
  return [top].concat(...ctx.outline.schemas.map(head => schemaRows(ctx, head, 1, q)));
};

/**
 * What the rows wait for: the request of every note that is loading, once each. Asking all of
 * them is idempotent in the store, so the sidebar may ask on every change.
 * @param {Row[]} rows
 * @returns {Array<import('./store').Request>}
 */
export const asksOf = rows => rows
  .filter(r => r.node.type === 'note' && r.node.note.state === 'loading')
  .map(r => r.node.note.ask);

/**
 * Where a key takes the selection. Left on an open row closes it (`toggle`), on a closed one goes
 * to its parent; Right on a closed row opens it, on an open one goes to its first child.
 * @param {Row[]} rows
 * @param {string|null} id          the selected row
 * @param {'ArrowUp'|'ArrowDown'|'ArrowLeft'|'ArrowRight'|'Home'|'End'|'PageUp'|'PageDown'} key
 * @param {number} page             rows in view
 * @returns {{select: string|null, toggle: string|null}}
 */
export const keyMove = (rows, id, key, page) => {
  const stay = { select: null, toggle: null };
  if (rows.length === 0) {
    return stay;
  }
  const at = rows.findIndex(r => r.id === id);
  const go = to => ({ select: rows[Math.max(0, Math.min(rows.length - 1, to))].id, toggle: null });
  if (at < 0) {
    return go(key === 'End' ? rows.length - 1 : 0);
  }
  const current = rows[at];
  const MOVES = {
    ArrowDown: () => go(at + 1),
    ArrowUp: () => go(at - 1),
    Home: () => go(0),
    End: () => go(rows.length - 1),
    PageDown: () => go(at + Math.max(1, page - 1)),
    PageUp: () => go(at - Math.max(1, page - 1)),
    ArrowRight: () => {
      if (current.expandable && !current.expanded) {
        return { select: null, toggle: current.id };
      }
      const next = rows[at + 1];
      return current.expanded && next && next.level > current.level ? go(at + 1) : stay;
    },
    ArrowLeft: () => {
      if (current.expandable && current.expanded) {
        return { select: null, toggle: current.id };
      }
      let parent = at - 1;
      while (parent >= 0 && rows[parent].level >= current.level) {
        parent -= 1;
      }
      return parent >= 0 ? go(parent) : stay;
    },
  };
  return MOVES[key] ? MOVES[key]() : stay;
};
