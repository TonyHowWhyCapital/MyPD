// The table names a query tab can offer, and which of them are closest to what is typed. Pure.
//
// A name list is made from one source at a time (the project model, the connected database) and
// lists are joined so that a table both know is one entry (joinNames). Ranking is one pass over
// the list per keystroke: no index and no cache of earlier queries, because the query changes
// with every letter and a pass over 5 000 names costs a few milliseconds.
//
// An entry knows how it is written: a model entry is folded the way the project's DDL was
// (writtenName), a database entry carries its parts as read and the style of its database and is
// written as stored (catalogName). writeName is the one switch between the two.

import { closeness, fold } from './closeness';
import { tableParts, writtenName } from '../testdata/sql_dialects';
import { catalogName } from './catalog/catalog_name';
import { reachParts, schemaKey } from './catalog/model';

/** @typedef {'table' | 'view'} NameKind */
/** @typedef {'model' | 'database'} NameSource */

/**
 * One name that can be inserted. Made only by `tableName`, so the keys always agree with
 * `name` and `display`; `nameList` adds `rank`.
 * @typedef {Object} TableName
 * @property {string} name       the physical name, as written in the model (`dbo.Orders`). A
 *                               database entry: its parts joined by '.', for the popup's caption
 *                               and the keys only, never split again
 * @property {string} display    the display name (`defName`), the database comment when the model
 *                               has no such table; '' when there is none
 * @property {NameKind} kind
 * @property {NameSource} source
 * @property {string[]} parts    model: tableParts(name), `['dbo', 'Orders']`. database: as read
 * @property {import('./catalog/model').NameStyle|null} style   database entries only, else null
 * @property {string|null} home  database entries: the schema the table is in, lower case, also
 *                               when `parts` leaves it out as the working one; the database
 *                               where there are no schemas; null when neither is known, and for
 *                               model entries
 * @property {string} key        fold(name), the schema included
 * @property {string} lastKey    fold of the last part, the table without its schema
 * @property {string} displayKey fold(display)
 * @property {number} rank       place of the name in alphabetical order among its list
 */

/**
 * What can be written into the editor as a name: an entry of a list (TableName is one), or a name
 * of a drag.
 * @typedef {{source: 'model', name: string}
 *   | {source: 'database', parts: string[], style: import('./catalog/model').NameStyle}} NameRef
 */

/**
 * @typedef {Object} NameList
 * @property {ReadonlyArray<TableName>} entries   in source order, one per physical name
 */

/**
 * @typedef {Object} Match
 * @property {TableName} entry
 * @property {number} score   closeness of the best key; see closeness.js
 */

/**
 * @param {{name: string, display?: string, kind: NameKind, source: NameSource}} raw
 * @returns {TableName | null}  null for a name that is empty after trimming
 */
export const tableName = (raw) => {
  const name = `${raw.name === undefined || raw.name === null ? '' : raw.name}`.trim();
  if (!name) {
    return null;
  }
  const parts = tableParts(name);
  const display = `${raw.display === undefined || raw.display === null ? '' : raw.display}`.trim();
  return Object.freeze({
    name,
    display: display === name ? '' : display,
    kind: raw.kind,
    source: raw.source,
    parts,
    style: null,
    home: null,
    key: fold(name),
    lastKey: fold(parts[parts.length - 1]),
    displayKey: fold(display === name ? '' : display),
    rank: 0,
  });
};

/**
 * The constructor of database entries: the parts as read, never through tableParts, and the
 * style of the database they are written in.
 * @param {{parts: string[], kind: NameKind, style: import('./catalog/model').NameStyle,
 *   comment?: string, home?: string|null}} raw
 * @returns {TableName | null}  null without parts
 */
export const catalogTableName = ({
  parts, kind, style, comment = '', home = null,
}) => {
  const name = parts.join('.');
  if (!name.trim()) {
    return null;
  }
  const display = `${comment}`.trim();
  const shown = display === name ? '' : display;
  return Object.freeze({
    name,
    display: shown,
    kind,
    source: 'database',
    parts: Object.freeze([...parts]),
    style,
    home: home ? home.toLowerCase() : null,
    key: fold(name),
    lastKey: fold(parts[parts.length - 1]),
    displayKey: fold(shown),
    rank: 0,
  });
};

/**
 * The text of a name in the editor: the one switch between the two rules. A plain string is a
 * model name.
 * @param {NameRef | string} ref
 * @param {string} dialect           the tab's dialect, which only model names are written for
 * @param {{opener?: string, skip?: number}} [options]
 * @returns {string}
 */
export const writeName = (ref, dialect, options) => {
  if (typeof ref === 'string') {
    return writtenName(ref, dialect, options);
  }
  return ref.source === 'database'
    ? catalogName(ref.parts, ref.style, options) : writtenName(ref.name, dialect, options);
};

/**
 * A name as plain text, for a comment or a string: the model's own spelling, or the parts of a
 * database name joined by '.', unquoted.
 * @param {NameRef | string} ref
 * @returns {string}
 */
export const plainName = (ref) => {
  if (typeof ref === 'string') {
    return ref;
  }
  return ref.source === 'database' ? ref.parts.join('.') : ref.name;
};

const before = (a, b) => (a.key !== b.key ? a.key < b.key : a.name < b.name);

// What makes two entries of a list one. Model names that differ only by case are one table to
// every database a model is written for. Tables read from a database are two whenever the
// database holds two: `Orders` beside `orders` on PostgreSQL, and a table `x.y` beside the table
// `y` of the schema `x`, so they are told apart by their parts as stored.
const sameAs = entry => (entry.source === 'database'
  ? `d\u0000${entry.parts.join('\u0000')}` : `m\u0000${entry.name.toLowerCase()}`);

/**
 * Builds a list from entries of one or more sources, the first one winning when two physical
 * names differ only by case (as modelTables does in query_check.js).
 * @param {ReadonlyArray<TableName | null>} entries
 * @returns {NameList}
 */
export const nameList = (entries) => {
  const first = new Map();
  entries.forEach((entry) => {
    entry && !first.has(sameAs(entry)) && first.set(sameAs(entry), entry);
  });
  const kept = Array.from(first.values());
  // the rank is the place in alphabetical order, so a tie in the ranking is a comparison of two
  // integers
  const order = kept.slice().sort((a, b) => (before(a, b) ? -1 : 1));
  const ranks = new Map(order.map((entry, i) => [entry, i]));
  return Object.freeze({
    entries: Object.freeze(kept.map(entry => Object.freeze({ ...entry, rank: ranks.get(entry) }))),
  });
};

const EMPTY_LIST = nameList([]);

let modelMemo = null;

/**
 * The tables and views of the project model. Logic entities are left out: they exist in no
 * database. Remembers the last answer by the identity of the two arrays, so a keystroke costs
 * nothing until the model changes; every tab of the project shares the slot.
 * @param {{entities?: Array<{defKey: string, defName?: string}>,
 *   views?: Array<{defKey: string, defName?: string}>} | null | undefined} dataSource
 * @returns {NameList}
 */
export const modelNames = (dataSource) => {
  const entities = dataSource && dataSource.entities;
  const views = dataSource && dataSource.views;
  if (modelMemo && modelMemo.entities === entities && modelMemo.views === views) {
    return modelMemo.list;
  }
  const of = (rows, kind) => (rows || []).map(row => row && tableName({
    name: row.defKey, display: row.defName, kind, source: 'model',
  }));
  const list = nameList([...of(entities, 'table'), ...of(views, 'view')]);
  modelMemo = { entities, views, list };
  return list;
};

const schemaOf = parts => (parts.length > 1 ? parts[parts.length - 2].toLowerCase() : null);
const tableOf = parts => parts[parts.length - 1].toLowerCase();

// One entry for a table the model and the database both have: the database's parts, source and
// style (only the database knows how the table is spelled, and so how to reach it), the model's
// display name. Twins are the same last part without case and a schema that agrees: the one
// the model names against the one the table is in (`home`, which a database entry knows also
// where its parts leave the working schema out). A model name without a schema agrees with any,
// and so does a table whose home is not known. A model name the database lacks stays as it is,
// written by its own rule: the model's `sales.orders` is not the `orders` of another schema.
const mergeTwins = (entries) => {
  const held = new Map();
  entries.forEach((entry) => {
    if (entry.source === 'database') {
      const key = tableOf(entry.parts);
      held.set(key, (held.get(key) || []).concat(entry));
    }
  });
  if (held.size === 0) {
    return entries;
  }
  const lender = new Map();
  const kept = entries.filter((entry) => {
    if (entry.source !== 'model') {
      return true;
    }
    const schema = schemaOf(entry.parts);
    const twins = (held.get(tableOf(entry.parts)) || []).filter(
      other => schema === null || other.home === null || schema === other.home);
    twins.forEach(twin => !lender.has(twin) && lender.set(twin, entry));
    return twins.length === 0;
  });
  return kept.map((entry) => {
    const model = lender.get(entry);
    return model && model.display
      ? { ...entry, display: model.display, displayKey: model.displayKey } : entry;
  });
};

let joinMemo = null;

/**
 * One list of several sources. Two entries of one source that differ only by case keep the
 * first. A table that the model and the database both have is one entry (mergeTwins), so the
 * popup lists it once and what is written reaches it. Remembers the last answer by the identity
 * of its arguments.
 * @param {...NameList} lists
 * @returns {NameList}
 */
export const joinNames = (...lists) => {
  if (lists.length === 1) {
    return lists[0];
  }
  if (joinMemo && joinMemo.lists.length === lists.length
    && joinMemo.lists.every((list, i) => list === lists[i])) {
    return joinMemo.list;
  }
  const list = nameList(mergeTwins(lists.flatMap(one => one.entries)));
  joinMemo = { lists, list };
  return list;
};

let catalogMemo = null;

/**
 * The tables and views of a loaded catalog as a name list, source 'database'. Remembers the last
 * answer by the identity of the view's outline and schemas, so a keystroke, and a load of
 * something else (details, a definition), cost nothing. A schema not loaded gives nothing. The
 * schema the connection works in gives one-part names, any other two-part names, as a person
 * types them (reachParts).
 * @param {{outline: Object, schemas: ReadonlyMap<string, Object>} | null} view   a CatalogView
 * @returns {NameList}
 */
export const catalogNames = (view) => {
  if (!view || view.outline.status !== 'ready') {
    return EMPTY_LIST;
  }
  if (catalogMemo && catalogMemo.outline === view.outline && catalogMemo.schemas === view.schemas) {
    return catalogMemo.list;
  }
  const { value: outline } = view.outline;
  const entries = [];
  outline.schemas.forEach((head) => {
    const loaded = view.schemas.get(schemaKey(head.name));
    if (!loaded || loaded.status !== 'ready') {
      return;
    }
    loaded.value.groups.forEach(({ kind, state }) => {
      if ((kind === 'table' || kind === 'view') && state.status === 'ready') {
        state.objects.forEach(object => entries.push(catalogTableName({
          parts: reachParts(object.ref, outline.currentSchema),
          kind,
          style: outline.style,
          comment: object.comment,
          // where there are no schemas, what a model name is qualified with is the database
          home: object.ref.schema !== null ? object.ref.schema : outline.database,
        })));
      }
    });
  });
  const list = nameList(entries);
  catalogMemo = { outline: view.outline, schemas: view.schemas, list };
  return list;
};

// The popup shows about ten rows; a longer list only costs ace's sort on every keystroke
export const LIMIT_TABLE = 50;
export const LIMIT_OTHER = 12;

const sameParts = (qualifier, parts) => qualifier.every((q, i) => parts[i].toLowerCase() === q);

/**
 * The names closest to `query`, best first, at most `limit`.
 *
 * Each name is compared through its keys (the table part, the whole `schema.table`, the display
 * name) and counts with the best of them. A display-name match ranks just under an equal
 * physical-name match: the scores are doubled, and a display match loses one. Ties are
 * alphabetical, by the rank the list gave each name.
 *
 * With a qualifier (`dbo.` typed before the query) names whose leading parts equal it (any case)
 * take part, and only the parts after it are matched. With `schemaless`, names that have no
 * schema take part as well: where a table is expected the qualifier is a schema, and a model
 * mostly holds its tables without one (`dbo.Ord` must find `Orders`). Elsewhere a qualifier is
 * as likely an alias, and they stay out. An empty query is close to every name, so it gives
 * them in alphabetical order.
 *
 * @param {NameList} list
 * @param {string} query            as typed; folded here
 * @param {{qualifier?: string[], limit?: number, schemaless?: boolean}} [options]
 * @returns {Match[]}
 */
export const rankNames = (list, query, {
  qualifier = [], limit = LIMIT_TABLE, schemaless = false,
} = {}) => {
  const typed = fold(query);
  const wanted = qualifier.map(q => q.toLowerCase());
  const hits = [];
  list.entries.forEach((entry) => {
    let score = 0;
    if (wanted.length) {
      if (entry.parts.length > wanted.length && sameParts(wanted, entry.parts)) {
        score = 2 * closeness(typed, fold(entry.parts.slice(wanted.length).join('.')));
      } else if (schemaless && entry.parts.length === 1) {
        score = 2 * closeness(typed, entry.lastKey);
      } else {
        return;
      }
    } else {
      score = 2 * Math.max(closeness(typed, entry.lastKey), closeness(typed, entry.key));
    }
    score = Math.max(score, 2 * closeness(typed, entry.displayKey) - 1);
    score > 0 && hits.push({ entry, score });
  });
  hits.sort(typed
    ? (a, b) => b.score - a.score || a.entry.rank - b.entry.rank
    : (a, b) => a.entry.rank - b.entry.rank);
  return hits.slice(0, limit);
};
