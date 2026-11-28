// The table names a query tab can offer, and which of them are closest to what is typed. Pure.
//
// A name list is made from one source at a time (the project model now, the connected database
// later) and lists are joined with the first source winning. Ranking is one pass over the list
// per keystroke: no index and no cache of earlier queries, because the query changes with every
// letter and a pass over 5 000 names costs a few milliseconds.

import { closeness, fold } from './closeness';
import { tableParts } from '../testdata/sql_dialects';

/** @typedef {'table' | 'view'} NameKind */
/** @typedef {'model' | 'database'} NameSource */

/**
 * One name that can be inserted. Made only by `tableName`, so the keys always agree with
 * `name` and `display`; `nameList` adds `rank`.
 * @typedef {Object} TableName
 * @property {string} name       the physical name, as written in the model (`dbo.Orders`)
 * @property {string} display    the display name (`defName`), '' when there is none
 * @property {NameKind} kind
 * @property {NameSource} source
 * @property {string[]} parts    tableParts(name): `['dbo', 'Orders']`
 * @property {string} key        fold(name), the schema included
 * @property {string} lastKey    fold of the last part, the table without its schema
 * @property {string} displayKey fold(display)
 * @property {number} rank       place of the name in alphabetical order among its list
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
    key: fold(name),
    lastKey: fold(parts[parts.length - 1]),
    displayKey: fold(display === name ? '' : display),
    rank: 0,
  });
};

const before = (a, b) => (a.key !== b.key ? a.key < b.key : a.name < b.name);

/**
 * Builds a list from entries of one or more sources, the first one winning when two physical
 * names differ only by case (as modelTables does in query_check.js).
 * @param {ReadonlyArray<TableName | null>} entries
 * @returns {NameList}
 */
export const nameList = (entries) => {
  const first = new Map();
  entries.forEach((entry) => {
    entry && !first.has(entry.name.toLowerCase()) && first.set(entry.name.toLowerCase(), entry);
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

let joinMemo = null;

/**
 * One list of several sources: a name of an earlier list hides the same name (any case) of a
 * later one, so the model's display name wins over a bare name read from the database.
 * Remembers the last answer by the identity of its arguments.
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
  const list = nameList(lists.flatMap(one => one.entries));
  joinMemo = { lists, list };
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
