// The catalog of one target as the query tab's tree and actions read it. Pure: types, ids and
// the few derivations every other catalog module shares. Nothing here knows the wire format of
// mypd.Catalog (read.js parses it into these shapes) or React.
//
// This file is the seam between the two halves of the feature: read.js answers in these shapes
// and everything from the store on reads them. Change it only with both sides in view.
//
// One model for every dialect. A dialect differs only in which kinds its outline lists
// (`Outline.kinds`, said by Java) and in how a name is written (`NameStyle`). There is no
// per-dialect branch past read.js except in statements.js and the name writer.

/** @typedef {'mssql'|'mysql'|'postgresql'|'oracle'|'sqlite'|'generic'} Dialect */

// The dialects the tree is held back on: the tab makes no target for them, so nothing is read,
// and the sidebar says so (`sqlConsole.catalog.notOffered`, which names them). Oracle's queries
// are in mypd.Catalog and passed their container tests, but the tree has had no real run on an
// Oracle database. Offering it there is that run, then taking the entry out.
/** @type {ReadonlyArray<Dialect>} */
export const NOT_OFFERED = Object.freeze(['oracle']);

/**
 * The kinds an outline lists. Columns, indexes and keys are not kinds: they are parts of a
 * table's Details and have no identity of their own outside it.
 * @typedef {'table'|'view'|'procedure'|'function'|'trigger'|'sequence'|'synonym'} ObjectKind
 */

/**
 * How a name read from this database is written back. Constant for the five dialects
 * (styleOf); for `generic` the outline reports it from DatabaseMetaData.
 * @typedef {Object} NameStyle
 * @property {Dialect} dialect
 * @property {'upper'|'lower'|'none'} fold   what the database does to a bare name
 * @property {'"'|'`'|'['} quote             the opening quote; `[` closes with `]`
 */

/**
 * The style the outline reports for each dialect (Java says it), for a statement written when
 * no outline could be read. `generic` is the guess of CatalogOutline when the driver tells
 * nothing.
 * @type {Readonly<Record<Dialect, NameStyle>>}
 */
export const DEFAULT_STYLES = Object.freeze({
  mssql: Object.freeze({ dialect: 'mssql', fold: 'none', quote: '[' }),
  mysql: Object.freeze({ dialect: 'mysql', fold: 'none', quote: '`' }),
  postgresql: Object.freeze({ dialect: 'postgresql', fold: 'lower', quote: '"' }),
  oracle: Object.freeze({ dialect: 'oracle', fold: 'upper', quote: '"' }),
  sqlite: Object.freeze({ dialect: 'sqlite', fold: 'none', quote: '"' }),
  generic: Object.freeze({ dialect: 'generic', fold: 'none', quote: '"' }),
});

/**
 * The identity of one object inside one target. Parts, never a dotted string: a name may hold
 * a dot. Two refs are the same object exactly when `objectId` gives the same string.
 * @typedef {Object} ObjectRef
 * @property {ObjectKind} kind
 * @property {string|null} schema    null where the dialect has no schema level (mysql, sqlite)
 * @property {string} name           as stored, never folded or trimmed
 * @property {string|null} parent    trigger: the table it belongs to (postgresql names triggers
 *                                   per table); null for every other kind
 * @property {string|null} specific  routine overloads (postgresql): the identity arguments,
 *                                   `integer, text`; null elsewhere and for other kinds
 */

/**
 * @typedef {Object} CatalogObject
 * @property {ObjectRef} ref
 * @property {string} id        objectId(ref)
 * @property {string} comment   '' when none; at most 256 characters (Java cuts)
 * @property {string} fold      lower-case name, what the search compares against
 */

/** @typedef {{code: string, message: string}} Failure   message already cleaned (Java + scrub) */

/**
 * One kind inside one schema. A kind that failed is a failure and has no objects: there is no
 * "partly listed" state. `truncated` says the outline stopped at its object budget here.
 * @typedef {{status: 'ready', objects: ReadonlyArray<CatalogObject>, truncated: boolean}
 *         | {status: 'failed', failure: Failure}} GroupState
 */

/** @typedef {{kind: ObjectKind, state: GroupState}} Group */

/**
 * The objects of one schema. `groups` is in KINDS order and holds exactly Outline.kinds.
 * `triggersOf` is the trigger group indexed by parent table, built once at parse, so a table's
 * "triggers" folder costs a lookup and not a scan.
 * `columns` holds the columns of every table and view of the schema, by object id, when the
 * outline call read them too (a database of ordinary size): opening a table then costs no
 * call. null when it did not (too many objects, or that read failed): columns then arrive
 * with Details. In these columns `key` is 'primary' or null; a foreign-key mark needs Details.
 * @typedef {Object} SchemaContents
 * @property {ReadonlyArray<Group>} groups
 * @property {ReadonlyMap<string, ReadonlyArray<CatalogObject>>} triggersOf   by parent name
 * @property {ReadonlyMap<string, ReadonlyArray<Column>> | null} columns      by objectId
 */

/**
 * @typedef {Object} SchemaHead
 * @property {string|null} name
 * @property {boolean} current   the schema the connection works in (at most one)
 */

/**
 * What the first call answers: the frame of the tree. Contents of each schema are kept apart
 * (CatalogView.schemas) because on Oracle and generic only the current schema comes with it.
 * @typedef {Object} Outline
 * @property {Dialect} dialect
 * @property {string} database          the database as the server names it ('' for sqlite/oracle)
 * @property {string|null} currentSchema
 * @property {NameStyle} style
 * @property {ReadonlyArray<ObjectKind>} kinds   the kinds this dialect lists, in KINDS order
 * @property {ReadonlyArray<SchemaHead>} schemas  [{name: null, current: true}] when no schema level
 */

/**
 * @typedef {Object} Column
 * @property {string} name
 * @property {string} type        as the database writes it: `varchar(40)`, `decimal(10,2)`
 * @property {boolean} nullable
 * @property {'primary'|'foreign'|null} key   primary wins over foreign
 * @property {string} comment
 * @property {boolean} computed   the database computes it and no INSERT or UPDATE may name it;
 *                                only the details of a table say so, false everywhere else
 */
/** @typedef {{name: string, unique: boolean, columns: string[]}} Index */
/**
 * @typedef {{name: string, type: 'primary'|'foreign', columns: string[],
 *   references: {table: ObjectRef, columns: string[]} | null}} Key
 */
/** @typedef {{name: string|null, type: string, mode: 'in'|'out'|'inout'}} Param */

/**
 * What a details call gives for one object: everything about it, so it replaces the columns
 * the outline may have carried. Asked for when a node needs more than those columns (indexes,
 * keys, parameters), when the outline carried none, or when a statement needs it.
 * @typedef {{kind: 'table', columns: Column[], indexes: Index[], keys: Key[]}
 *         | {kind: 'view', columns: Column[]}
 *         | {kind: 'routine', params: Param[], returns: 'scalar'|'table'|'none'}} Details
 */

/**
 * A definition. `assembled`: built by mypd.Catalog from the catalog because the database has
 * no function that gives the original (tables on SQL Server, PostgreSQL, generic; sequences
 * and synonyms on SQL Server). The dialog says so.
 * @typedef {Object} Source
 * @property {string} text
 * @property {'database'|'assembled'} origin
 * @property {boolean} truncated    cut at SOURCE_LIMIT
 * @property {number|null} length   the whole length when known
 */

/**
 * The load state of anything the store fetches. A cancelled load is `failed` with code
 * CANCELLED, so every consumer handles one failure state and offers retry the same way.
 * @template T
 * @typedef {{status: 'idle'} | {status: 'loading'} | {status: 'ready', value: T}
 *         | {status: 'failed', failure: Failure}} Load
 */

export const SOURCE_LIMIT = 1048576;
export const CANCELLED = 'CANCELLED';

export const IDLE = Object.freeze({ status: 'idle' });
export const LOADING = Object.freeze({ status: 'loading' });
export const ready = value => Object.freeze({ status: 'ready', value });
export const failed = failure => Object.freeze({ status: 'failed', failure });

// \u0000 cannot be in a name the parser keeps (read.js drops such names), so ids never collide
const SEP = '\u0000';

/**
 * The one string a ref is known by: map keys, React keys, node ids. Never parsed back.
 * @param {ObjectRef} ref
 * @returns {string}
 */
export const objectId = ref => ['o', ref.kind, ref.schema === null ? SEP : ref.schema,
  ref.parent || '', ref.name, ref.specific || ''].join(SEP);

/** @param {string|null} schema */
export const schemaKey = schema => (schema === null ? SEP : `s${SEP}${schema}`);

/**
 * The parts that reach `ref` from a session in `currentSchema`: the schema is left out when it
 * is the one the connection works in, so an insert reads like what a person types. SQL Server
 * scalar functions are the exception and keep it (statements.js asks with keepSchema).
 * @param {ObjectRef} ref
 * @param {string|null} currentSchema
 * @param {{keepSchema?: boolean}} [options]
 * @returns {string[]}  one or two parts
 */
export const reachParts = (ref, currentSchema, { keepSchema = false } = {}) => (
  ref.schema === null || (!keepSchema && ref.schema === currentSchema)
    ? [ref.name] : [ref.schema, ref.name]);

/**
 * The text a person reads for a ref (summary, dialog title): parts joined by '.', unquoted.
 * Display only; never written into SQL and never split again.
 * @param {ObjectRef} ref
 */
export const refLabel = ref => (ref.schema === null ? ref.name : `${ref.schema}.${ref.name}`);

// The order names are listed in, in the tree and in the editor's list alike: A to Z without
// case, numbers by their value (G2 before G10), and two names that differ only by case by the
// name as stored. One collator, so the order is the same on every machine.
const AZ = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** @param {string} a @param {string} b @returns {number} */
export const nameOrder = (a, b) => {
  if (a === b) {
    return 0;
  }
  return AZ.compare(a, b) || (a < b ? -1 : 1);
};
