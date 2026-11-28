// Catalogs built by hand, in the types of src/lib/sqlconsole/catalog/model.js, for the tests of
// everything that reads the catalog: the name list, the rows, the store, the sidebar. Not a
// test: jest reads only *.test.js.
import {
  failed, objectId, ready, schemaKey,
} from '../src/lib/sqlconsole/catalog/model';

export const STYLES = {
  mssql: { dialect: 'mssql', fold: 'none', quote: '[' },
  mysql: { dialect: 'mysql', fold: 'none', quote: '`' },
  postgresql: { dialect: 'postgresql', fold: 'lower', quote: '"' },
  oracle: { dialect: 'oracle', fold: 'upper', quote: '"' },
  sqlite: { dialect: 'sqlite', fold: 'none', quote: '"' },
  // H2, DB2 and the like store a bare name in upper case
  generic: { dialect: 'generic', fold: 'upper', quote: '"' },
};

export const refOf = (kind, schema, name, extra = {}) => ({
  kind, schema, name, parent: null, specific: null, ...extra,
});

/** A catalog object: what the outline lists for one name. */
export const objectOf = (kind, schema, name, comment = '', extra = {}) => {
  const ref = refOf(kind, schema, name, extra);
  return {
    ref, id: objectId(ref), comment, fold: name.toLowerCase(),
  };
};

export const table = (schema, name, comment) => objectOf('table', schema, name, comment);
export const viewObject = (schema, name, comment) => objectOf('view', schema, name, comment);

/** @param {Array<[string, Array|Object]>} groups  [kind, objects] or [kind, {failure}] */
export const contentsOf = (groups, extra = {}) => ({
  groups: groups.map(([kind, what]) => ({
    kind,
    state: Array.isArray(what)
      ? { status: 'ready', objects: what, truncated: false }
      : { status: 'failed', failure: what.failure },
  })),
  triggersOf: new Map(),
  columns: null,
  ...extra,
});

/**
 * An outline frame. `schemas` are the names, or null for a dialect with no schema level; the
 * first is the current one unless `current` says otherwise.
 */
export const outlineOf = ({
  dialect = 'postgresql', schemas = ['public'], current = schemas ? schemas[0] : null,
  kinds = ['table', 'view', 'procedure', 'function', 'sequence', 'trigger'], database = 'sales',
} = {}) => ({
  dialect,
  database,
  currentSchema: current,
  style: STYLES[dialect],
  kinds,
  schemas: schemas ? schemas.map(name => ({ name, current: name === current }))
    : [{ name: null, current: true }],
});

/**
 * The part of a store view the name list and the rows read: a ready outline and the contents of
 * the schemas given as [name, contents] pairs (name null for a dialect with no schema level).
 */
export const viewOf = (outline, contents = [], more = {}) => ({
  key: 'cat:t',
  target: { key: 'cat:t', title: { conn: 'Main', database: 'sales' } },
  outline: ready(outline),
  schemas: new Map(contents.map(([name, one]) => [schemaKey(name), ready(one)])),
  details: new Map(),
  sources: new Map(),
  stale: false,
  ...more,
});

export const failure = (code = 'SQL_ERROR', message = 'denied') => ({ code, message });
export const failedLoad = (code, message) => failed(failure(code, message));

// ---------------------------------------------------------------- calls, targets

/**
 * Calls that answer when the test says so, in place of read.js: each call made is logged with its
 * parameters and its resolve and reject, and cancelling one rejects it with CANCELLED as read.js
 * does.
 */
export const fakeCalls = () => {
  const log = { outline: [], details: [], source: [] };
  const make = lane => (shell, target, arg) => {
    const made = { shell, target, arg };
    made.promise = new Promise((resolve, reject) => Object.assign(made, { resolve, reject }));
    made.cancel = jest.fn(() => made.reject({ code: 'CANCELLED', message: '' }));
    log[lane].push(made);
    return made;
  };
  return {
    log,
    calls: {
      outlineCall: make('outline'), detailsCall: make('details'), sourceCall: make('source'),
    },
  };
};

/** Lets every promise that is ready run. */
export const flush = () => new Promise(resolve => setImmediate(resolve));

/**
 * target.js for the tests of the tab: the key says the connection and the database, nothing is
 * hashed. A connection without a URL has no target, as in the real one.
 */
export const targetMock = () => ({
  catalogTarget: jest.fn((dataSource, conn, database) => (conn.properties && conn.properties.url
    ? {
      key: `cat:${conn.defKey}:${database}`,
      connKey: conn.defKey,
      database,
      dialect: 'mysql',
      title: { conn: conn.defName, database },
    } : null)),
  catalogKeyOfPlan: jest.fn((dataSource, plan) => `cat:${plan.conn.key}:${plan.database}`),
});

// ---------------------------------------------------------------- the store's tests

/** What a call is given as its shell. */
export const shell = { projectFile: 'p1', getDataSource: () => ({}), getConfig: () => ({}) };
/** A target by its name, as catalogTarget would give one (no hash: the key says the name). */
export const targetOf = (name = 'a') => ({
  key: `cat:${name}`, connKey: 'c1', database: '', dialect: 'postgresql', title: { conn: name, database: '' },
});
