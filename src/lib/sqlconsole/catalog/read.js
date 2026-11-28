// The three calls of mypd.Catalog (mode `catalog` of mypd.TestData) and the parse of their
// answers into the shapes of model.js. The only module that knows the wire format: past it
// there are only domain types.
//
// Each call is one JVM (about 1.1 s with the quick start, plus the queries). The password
// travels only in the owner-only parameter file of runTool, the tool stops when its standard
// input ends (cancel, or the app going away), and error texts come back cleaned and are
// scrubbed once more here.
//
// Seam file: the signatures and the types they name are fixed, the bodies belong to the data
// layer. The store takes these three functions as a dependency, so it is built and tested
// against fakes that answer in the same shapes.
//
// The wire format is written once, in scripts/java/mypd/Catalog.java. What does not fit the
// model is left out here and not failed: a kind this renderer does not know (a newer Java), a
// name that is empty, 512 characters or longer, or holds \u0000, an object of a schema that was
// not listed. A body that is not an object at all, or a list that does not hold what was asked
// for, is BAD_ANSWER.

import { readCatalog } from '../../testdata/db';
import { targetOf } from '../run';
import { connOfTarget } from './target';
import {
  CANCELLED, NOT_OFFERED, SOURCE_LIMIT, failed, nameOrder, objectId, ready, schemaKey,
} from './model';

/** @typedef {{getDataSource: () => Object, getConfig: () => Object, projectFile: string}} Shell */

/**
 * A call that is under way. `promise` resolves with the answer and rejects with a Failure
 * ({code, message}, the message cleaned). After `cancel()` it rejects with code CANCELLED.
 * It never rejects with anything else.
 * @template T
 * @typedef {{promise: Promise<T>, cancel: () => void}} Call
 */

/**
 * What an outline call gives: the frame, and the contents of every schema it read, by
 * schemaKey(name). On the first call (schemas null) the frame is whole and the contents are
 * those of the schemas read with it: every schema on SQL Server and PostgreSQL, the working
 * one on Oracle and generic, the one unnamed schema on MySQL and SQLite. On a later call
 * (schemas named) the frame is the same and the contents are those of the schemas asked for.
 * @typedef {{outline: import('./model').Outline,
 *   contents: Map<string, import('./model').SchemaContents>}} OutlineAnswer
 */

// The most a details call takes at once. The store batches up to this.
export const MAX_DETAILS = 50;

// The limits of one outline call (Catalog.java holds the same numbers as defaults). A database
// of at most COLUMNS_UP_TO tables and views in a schema gets their columns with the outline.
export const MAX_OBJECTS = 20000;
export const COLUMNS_UP_TO = 2000;
export const MAX_COLUMNS = 60000;

const MAX_NAME = 512;
const MAX_COMMENT = 256;
const MAX_MESSAGE = 2000;
const DIALECTS = ['mssql', 'mysql', 'postgresql', 'oracle', 'sqlite', 'generic'];
// Must equal Catalog.KINDS in scripts/java/mypd/Catalog.java: tests/sqlconsole_catalog_wire.test.js
// reads the Java source and compares.
export const WIRE_KINDS = Object.freeze(['table', 'view', 'procedure', 'function', 'sequence',
  'trigger', 'synonym']);

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const usable = v => typeof v === 'string' && v.length > 0 && v.length < MAX_NAME
  && !v.includes('\u0000');
const cut = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const frozen = value => Object.freeze(value);
const bad = what => Object.assign(new Error(`The catalog answer cannot be used: ${what}`),
  { code: 'BAD_ANSWER' });

/**
 * Removes anything that looks like a JDBC URL or a password from a message, and cuts it at
 * 2000 characters.
 * @param {string} message
 */
export const scrub = message => `${message === undefined || message === null ? '' : message}`
  // the value first, braces and all (SQL Server's way to hold a space or a semicolon): a URL
  // ends at the first space, and the rest of such a value would stay behind it
  .replace(/(password|pwd)\s*=\s*(\{[^}]*\}|[^;&\s]*)/gi, '$1=***')
  .replace(/jdbc:[^\s'"]+/gi, '<jdbc url>')
  .slice(0, MAX_MESSAGE);

/**
 * A rejection of runTool (or any thrown thing) as a Failure: {code, message} with the message
 * scrubbed.
 * @param {unknown} error
 * @returns {import('./model').Failure}
 */
export const failureOf = (error) => {
  const e = isObject(error) || error instanceof Error ? error : {};
  return frozen({
    code: typeof e.code === 'string' && e.code ? e.code : 'TOOL_FAILED',
    message: scrub(typeof e.message === 'string' ? e.message : (typeof error === 'string' ? error : '')),
  });
};

/**
 * The connection to call with, found again in the LATEST dataSource. A call whose target no
 * longer has the key it was asked under is refused with TARGET_CHANGED before any JVM starts:
 * the tab has moved on and will ask for its new target itself.
 * @param {Shell} shell
 * @param {import('./target').CatalogTarget} target
 */
const connFor = (shell, target) => {
  const latest = shell.getDataSource();
  const conn = connOfTarget(latest, target, shell.projectFile);
  if (!conn) {
    throw Object.assign(new Error('The connection of this tree has changed'),
      { code: 'TARGET_CHANGED' });
  }
  return { dataSource: latest, config: shell.getConfig(), conn: targetOf(conn, target.database) };
};

/**
 * One readCatalog call as a Call. Whatever goes wrong, before the JVM or after, is a Failure
 * in the rejection; after cancel() it is CANCELLED even when the tool had just finished.
 */
const call = (shell, target, options, parse) => {
  let handle = null;
  let cancelled = false;
  const promise = new Promise((resolve, reject) => {
    const end = error => reject(cancelled
      ? failureOf({ code: CANCELLED, message: 'Cancelled' }) : failureOf(error));
    try {
      const { dataSource, config, conn } = connFor(shell, target);
      // The tool refuses a database the tree is held back on, by what the server says it is:
      // the tab's own gate goes by the connection's type and URL, which a wrapped URL hides
      handle = readCatalog(dataSource, config, conn, { ...options, refuse: NOT_OFFERED });
    } catch (error) {
      end(error);
      return;
    }
    handle.promise.then((body) => {
      if (cancelled) {
        end();
        return;
      }
      try {
        resolve(parse(body));
      } catch (error) {
        end(error);
      }
    }, end);
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      if (handle) {
        handle.cancel();
      }
    },
  };
};

/**
 * @param {Shell} shell
 * @param {import('./target').CatalogTarget} target
 * @param {Array<string|null>|null} schemas   null: the first outline. Else only these schemas
 * @returns {Call<OutlineAnswer>}
 */
export const outlineCall = (shell, target, schemas) => call(shell, target, {
  op: 'outline',
  schemas,
  maxObjects: MAX_OBJECTS,
  columnsUpTo: COLUMNS_UP_TO,
  maxColumns: MAX_COLUMNS,
}, parseOutline);

const wireRef = ref => ({
  kind: ref.kind, schema: ref.schema, name: ref.name, parent: ref.parent, specific: ref.specific,
});

/**
 * @param {Shell} shell
 * @param {import('./target').CatalogTarget} target
 * @param {import('./model').ObjectRef[]} refs   1 to MAX_DETAILS tables, views or routines
 * @returns {Call<Array<import('./model').Load<import('./model').Details>>>}
 *   one per ref, in the order of refs, each `ready` or `failed`
 */
export const detailsCall = (shell, target, refs) => call(shell, target, {
  op: 'details', objects: refs.map(wireRef),
}, body => parseDetails(body, refs.length));

/**
 * @param {Shell} shell
 * @param {import('./target').CatalogTarget} target
 * @param {import('./model').ObjectRef} ref
 * @returns {Call<import('./model').Source>}
 */
export const sourceCall = (shell, target, ref) => call(shell, target, {
  op: 'source', object: wireRef(ref), maxChars: SOURCE_LIMIT,
}, parseSource);

// ------------------------------------------------------------------ parse

/**
 * One column as the wire writes it: [name, type, nullable, 'primary' | 'foreign' | null, comment].
 * `computed` comes apart, with the details of a table; the outline does not say it.
 */
const parseColumn = (c, computed = []) => {
  if (!Array.isArray(c) || !usable(c[0])) {
    return null;
  }
  return frozen({
    name: c[0],
    type: typeof c[1] === 'string' ? c[1] : '',
    nullable: c[2] !== false,
    key: c[3] === 'primary' || c[3] === 'foreign' ? c[3] : null,
    comment: cut(c[4], MAX_COMMENT),
    computed: computed.includes(c[0]),
  });
};

const parseColumns = (list, computed) => frozen((Array.isArray(list) ? list : [])
  .map(c => parseColumn(c, computed)).filter(c => c !== null));

const computedOf = (list) => {
  if (list === undefined) {
    return [];
  }
  if (!Array.isArray(list) || !list.every(name => typeof name === 'string')) {
    throw bad('computed columns are not a list of names');
  }
  return list;
};

/** The kinds this renderer knows from the kinds Java listed, in the order of WIRE_KINDS. */
const kindsOf = list => WIRE_KINDS.filter(k => Array.isArray(list) && list.includes(k));

/** The schemas of the frame that can be shown, by their index on the wire. */
const readHeads = (list) => {
  const heads = [];
  const index = new Map();
  const listed = new Set();
  let current = false;
  (Array.isArray(list) ? list : []).forEach((s, i) => {
    const name = isObject(s) ? s.name : undefined;
    if (!isObject(s) || (name !== null && !usable(name)) || heads.some(h => h.name === name)) {
      return;
    }
    index.set(i, heads.length);
    heads.push(frozen({ name, current: s.current === true && !current }));
    current = current || s.current === true;
    if (s.listed === true) {
      listed.add(i);
    }
  });
  return { heads, index, listed };
};

/**
 * Boundary validation. Drops what does not fit the model instead of failing the whole outline:
 *   - a kind not in WIRE_KINDS (a newer Java, an older renderer) is left out with its objects;
 *   - a name that is empty, 512 characters or longer, or holds \u0000 is left out;
 *   - an object whose schemaIndex points at a schema that was not listed is left out;
 *   - comments are cut at 256.
 * Sorts objects by nameOrder. Builds SchemaContents.triggersOf. Freezes everything.
 * A body that is not an object at all throws BAD_ANSWER.
 * @param {unknown} body
 * @returns {OutlineAnswer}
 */
export const parseOutline = (body) => {
  if (!isObject(body)) {
    throw bad('not an object');
  }
  const dialect = DIALECTS.includes(body.dialect) ? body.dialect : 'generic';
  const kinds = kindsOf(body.kinds);
  const { heads, index, listed } = readHeads(body.schemas);
  if (heads.length === 0) {
    throw bad('no schemas');
  }
  const fold = isObject(body.style) && ['upper', 'lower', 'none'].includes(body.style.fold)
    ? body.style.fold : 'none';
  const quote = isObject(body.style) && ['"', '`', '['].includes(body.style.quote)
    ? body.style.quote : '"';
  const outline = frozen({
    dialect,
    database: typeof body.database === 'string' ? body.database : '',
    currentSchema: usable(body.currentSchema) ? body.currentSchema : null,
    style: frozen({ dialect, fold, quote }),
    kinds: frozen(kinds),
    schemas: frozen(heads),
  });

  // wire index of a schema -> kind -> {objects, truncated, failure}
  const groups = new Map();
  [...listed].filter(i => index.has(i)).forEach((i) => {
    groups.set(i, new Map(kinds.map(k => [k, { objects: [], truncated: false, failure: null }])));
  });
  const groupOf = (i, kind) => (groups.get(i) || new Map()).get(kind);

  (Array.isArray(body.objects) ? body.objects : []).forEach((row) => {
    const group = Array.isArray(row) ? groupOf(row[0], row[1]) : null;
    if (!group || !usable(row[2])) {
      return;
    }
    const kind = row[1];
    const schema = heads[index.get(row[0])].name;
    const ref = frozen({
      kind,
      schema,
      name: row[2],
      parent: kind === 'trigger' && usable(row[5]) ? row[5] : null,
      specific: (kind === 'procedure' || kind === 'function') && typeof row[3] === 'string'
        ? row[3] : null,
    });
    group.objects.push(frozen({
      ref, id: objectId(ref), comment: cut(row[4], MAX_COMMENT), fold: row[2].toLowerCase(),
    }));
  });
  (Array.isArray(body.truncated) ? body.truncated : []).forEach((t) => {
    const group = Array.isArray(t) ? groupOf(t[0], t[1]) : null;
    if (group) {
      group.truncated = true;
    }
  });
  (Array.isArray(body.failures) ? body.failures : []).forEach((f) => {
    const group = isObject(f) ? groupOf(f.schemaIndex, f.kind) : null;
    if (group) {
      group.failure = failureOf(f);
    }
  });

  const columnsOf = columnsByObject(body, index, heads, groups);
  const contents = new Map();
  groups.forEach((byKind, i) => {
    const schema = heads[index.get(i)].name;
    const list = kinds.map(kind => {
      const g = byKind.get(kind);
      if (g.failure) {
        return frozen({ kind, state: frozen({ status: 'failed', failure: g.failure }) });
      }
      g.objects.sort((a, b) => nameOrder(a.ref.name, b.ref.name));
      return frozen({
        kind,
        state: frozen({ status: 'ready', objects: frozen(g.objects), truncated: g.truncated }),
      });
    });
    const triggers = new Map();
    const triggerGroup = list.find(g => g.kind === 'trigger');
    if (triggerGroup && triggerGroup.state.status === 'ready') {
      triggerGroup.state.objects.forEach((o) => {
        const { parent } = o.ref;
        if (parent !== null) {
          triggers.set(parent, triggers.get(parent) || []);
          triggers.get(parent).push(o);
        }
      });
      triggers.forEach(members => frozen(members));
    }
    contents.set(schemaKey(schema), frozen({
      groups: frozen(list), triggersOf: triggers, columns: columnsOf.get(i) || null,
    }));
  });
  return { outline, contents };
};

/**
 * Per listed schema: the columns of its tables and views by object id, or no entry when the
 * outline left them out (too many objects or columns, or the read failed).
 */
const columnsByObject = (body, index, heads, groups) => {
  const out = new Map();
  (Array.isArray(body.columns) ? body.columns : []).forEach((c) => {
    if (isObject(c) && c.status === 'ok' && groups.has(c.schemaIndex)) {
      out.set(c.schemaIndex, new Map());
    }
  });
  (Array.isArray(body.cols) ? body.cols : []).forEach((row) => {
    const map = Array.isArray(row) ? out.get(row[0]) : null;
    if (!map || !['table', 'view'].includes(row[1]) || !usable(row[2])) {
      return;
    }
    const ref = { kind: row[1], schema: heads[index.get(row[0])].name, name: row[2], parent: null, specific: null };
    map.set(objectId(ref), parseColumns(row[3]));
  });
  return out;
};

const strings = list => frozen((Array.isArray(list) ? list : []).filter(v => typeof v === 'string'));

const parseIndex = row => (Array.isArray(row) && usable(row[0])
  ? frozen({ name: row[0], unique: row[1] === true, columns: strings(row[2]) }) : null);

const parseKey = (row) => {
  if (!Array.isArray(row) || typeof row[0] !== 'string' || !['primary', 'foreign'].includes(row[1])) {
    return null;
  }
  const refers = row[1] === 'foreign' && usable(row[4]);
  return frozen({
    name: row[0],
    type: row[1],
    columns: strings(row[2]),
    references: refers ? frozen({
      table: frozen({
        kind: 'table', schema: usable(row[3]) ? row[3] : null, name: row[4], parent: null, specific: null,
      }),
      columns: strings(row[5]),
    }) : null,
  });
};

const parseParam = row => (Array.isArray(row) ? frozen({
  name: usable(row[0]) ? row[0] : null,
  type: typeof row[1] === 'string' ? row[1] : '',
  mode: ['out', 'inout'].includes(row[2]) ? row[2] : 'in',
}) : null);

const listOf = (list, parse) => frozen((Array.isArray(list) ? list : []).map(parse)
  .filter(v => v !== null));

const parseDetail = (d) => {
  if (!isObject(d)) {
    throw bad('details are not an object');
  }
  if (d.kind === 'table') {
    return frozen({
      kind: 'table',
      columns: parseColumns(d.columns, computedOf(d.computed)),
      indexes: listOf(d.indexes, parseIndex),
      keys: listOf(d.keys, parseKey),
    });
  }
  if (d.kind === 'view') {
    return frozen({ kind: 'view', columns: parseColumns(d.columns) });
  }
  if (d.kind === 'routine') {
    return frozen({
      kind: 'routine',
      params: listOf(d.params, parseParam),
      returns: ['scalar', 'table', 'none'].includes(d.returns) ? d.returns : 'none',
    });
  }
  throw bad(`details of a ${d.kind}`);
};

/**
 * One answer per ref, in the order asked. An object that cannot be read, or whose answer does
 * not fit, is a failure of that object alone. An answer that is not a list of `count` throws
 * BAD_ANSWER.
 * @param {unknown} body
 * @param {number} count
 * @returns {Array<import('./model').Load<import('./model').Details>>}
 */
export const parseDetails = (body, count) => {
  if (!isObject(body) || !Array.isArray(body.objects) || body.objects.length !== count) {
    throw bad(`not ${count} answers`);
  }
  return body.objects.map((item) => {
    try {
      if (isObject(item) && item.status === 'ok') {
        return ready(parseDetail(item.details));
      }
      if (isObject(item) && item.status === 'failed') {
        return failed(failureOf(item));
      }
      throw bad('an answer is neither ok nor failed');
    } catch (error) {
      return failed(failureOf(error));
    }
  });
};

/**
 * A definition. The text is cut at SOURCE_LIMIT here too, whatever Java did, and says so.
 * An answer without a text, or from an origin this renderer does not know, throws BAD_ANSWER.
 * @param {unknown} body
 * @returns {import('./model').Source}
 */
export const parseSource = (body) => {
  if (!isObject(body) || typeof body.text !== 'string'
    || !['database', 'assembled'].includes(body.origin)) {
    throw bad('no text');
  }
  const over = body.text.length > SOURCE_LIMIT;
  return frozen({
    text: over ? body.text.slice(0, SOURCE_LIMIT) : body.text,
    origin: body.origin,
    truncated: over || body.truncated === true,
    length: !over && Number.isFinite(body.length) && body.length >= 0 ? body.length : null,
  });
};
