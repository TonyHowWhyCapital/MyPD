// The rows of a query result written as SQL for the table they came from. Pure.
//
// For the table `orders (id int identity key, note varchar, rv rowversion)` on SQL Server, and
// the row (7, 'it''s'), the eight forms are:
//
//   insert        INSERT INTO orders (id, note) VALUES (7, N'it''s');
//   insertNoAuto  INSERT INTO orders (note) VALUES (N'it''s');
//   insertNoKey   INSERT INTO orders (note) VALUES (N'it''s');
//   delete        DELETE FROM orders WHERE id = 7;
//   deleteInsert  the delete line, then the insert line
//   update        UPDATE orders SET note = N'it''s' WHERE id = 7;
//   select        SELECT * FROM orders WHERE id = 7;
//   where         WHERE id = 7
//
// A statement is written only from what is known. A result column is written only when the
// statement listed it as a plain column of the table (or by `*`): an alias over an expression
// would put the expression's value into the column. A column the database computes, whether the
// driver says so (`readOnly`: SQL Server's rowversion and computed columns) or the catalog does
// (`fixed`: generated columns everywhere), is out of every INSERT list, SET and loose WHERE.
//
// Every form is refused when no result column is written: a statement of placeholders alone
// says nothing of the rows, and a menu that says it copied one misleads.
//
// deleteInsert is refused, and nothing is written, unless the row is found by its whole primary
// key and holds every column of the table that can be written: its DELETE runs first, and an
// INSERT of part of a row, or a WHERE that reaches no row or several, loses data.
//
// The insert lines of the first and the fifth form are wrapped in SET IDENTITY_INSERT, because
// SQL Server refuses a value for an identity column otherwise (and in deleteInsert the DELETE
// would already have run). PostgreSQL takes OVERRIDING SYSTEM VALUE for the same reason: an
// identity column made GENERATED ALWAYS refuses a value without it, and the clause is accepted
// on a serial, on an identity BY DEFAULT and on a table with neither (measured on 16). A value so
// written does not move the column's sequence on.
//
// A statement made from half a value must not run: a value that was not read whole is written
// as a placeholder, and the statement stops with a syntax error until someone fills it in. In
// deleteInsert the DELETE of such a row is held back the same way, or it would run alone.

import { sqlLiteral } from '../testdata/sql_dialects';
import { catalogName } from './catalog/catalog_name';
import { placeholder } from './catalog/statements';

/** In menu order. */
export const ROW_FORMS = ['insert', 'insertNoAuto', 'insertNoKey', 'delete', 'deleteInsert',
  'update', 'select', 'where'];

/**
 * The table the rows are written for.
 * @typedef {Object} RowTable
 * @property {string} name      the table as a statement writes it (already quoted where needed)
 * @property {string} dialect   'mssql'|'mysql'|'postgresql'|'oracle'|'sqlite'|'generic'
 * @property {import('./catalog/model').NameStyle} style   how a column name is written
 * @property {ReadonlyArray<{name: string, key: boolean, fixed?: boolean}> | null} columns
 *   the table's own columns, in its order, with the primary key marked and the columns the
 *   database computes `fixed`; null when they could not be read
 */

/**
 * What the writer had to do that the user must know.
 * @typedef {Object} RowNotes
 * @property {boolean} unknown   the table's columns were not known: the result's own names were
 *   used
 * @property {boolean} loose     the WHERE is not the whole primary key
 * @property {number} cut        values that were not read whole and stand as placeholders
 * @property {string[]} skipped  result columns that are no column of the table, or not plain
 */

/**
 * @typedef {null | {reason: 'noColumns'} | {reason: 'noKey'}
 *   | {reason: 'partial', missing: string[]}} Refusal
 */

const KINDS = {};
[['bool', [-7, 16]], ['int', [-6, 5, 4, -5]], ['decimal', [2, 3, 6, 7, 8]], ['date', [91]],
  ['time', [92, 2013]], ['datetime', [93]], ['binary', [-2, -3, -4, 2004]],
].forEach(([kind, types]) => types.forEach((type) => {
  KINDS[type] = kind;
}));

// What `=` cannot compare, by dialect. Every other column of a row without a key is tested: a
// WHERE that leaves a column out matches more rows than the one that was copied, while a test the
// database refuses only stops the statement.
const NOT_COMPARED = {
  mssql: /^(text|ntext|image|xml|geography|geometry)$/i,
  postgresql: /^(json|xml|point|line|lseg|box|path|polygon|circle)$/i,
  oracle: /^(clob|nclob|blob|bfile|long|long raw|xmltype)$/i,
};

const isWhole = cell => typeof cell !== 'object' || cell === null
  || cell.clipped.length >= (cell.binary ? 2 : 1) * cell.length;

// the result columns that are written, with what the statements need of each
const writtenColumns = (table, columns) => {
  const skipped = [];
  const list = [];
  const plain = columns.map((column, index) => ({ column, index })).filter(({ column }) => {
    if (column.plain !== true) {
      skipped.push(column.name);
    }
    return column.plain === true;
  });
  if (table.columns === null) {
    const seen = new Set();
    plain.forEach(({ column, index }) => {
      if (!seen.has(column.name)) {
        seen.add(column.name);
        list.push({
          index, name: column.name, key: false, fixed: false, order: index,
        });
      }
    });
    return { list, skipped };
  }
  const used = new Set();
  plain.forEach(({ column, index }) => {
    const lower = column.name.toLowerCase();
    const same = table.columns.filter(own => own.name.toLowerCase() === lower);
    const found = table.columns.find(own => own.name === column.name)
      || (same.length === 1 ? same[0] : null);
    if (!found) {
      skipped.push(column.name);
    } else if (!used.has(found.name)) {
      used.add(found.name);
      list.push({
        index,
        name: found.name,
        key: found.key,
        fixed: found.fixed === true,
        order: table.columns.indexOf(found),
      });
    }
  });
  return { list, skipped };
};

// The kind a value is written as: its own nature, the declared type only refining a text
const kindOf = (cell, jdbcType, dialect) => {
  if (typeof cell === 'boolean') {
    return 'bool';
  }
  if (typeof cell === 'number') {
    return 'decimal';
  }
  if (typeof cell === 'object') {
    return cell.binary === true ? 'binary' : 'string';
  }
  const declared = KINDS[jdbcType] || 'string';
  // MySQL: a BIT too big for JavaScript travels as digits, and a quoted text there would be
  // stored as bytes. PostgreSQL: a bit string travels as text and is refused as a number.
  if (declared === 'bool' && dialect === 'mysql' && /^[0-9]+$/.test(cell)) {
    return 'decimal';
  }
  return declared === 'binary' ? 'string' : declared;
};

/**
 * @param {string} form                       one of ROW_FORMS
 * @param {RowTable} table
 * @param {ReadonlyArray<{name: string, typeName: string, jdbcType: number, plain: boolean,
 *   auto?: boolean, readOnly?: boolean}>} columns
 *   the result's columns; `plain`: the statement listed it as a plain column of the table
 * @param {ReadonlyArray<ReadonlyArray<import('./model').Cell>>} rows   the rows to write, in order
 * @returns {{text: string, notes: RowNotes, refused: Refusal}}   refused: noColumns for every
 *   form, the others only for deleteInsert; the text is then ''
 */
export const rowSql = (form, table, columns, rows) => {
  const mssql = table.dialect === 'mssql';
  const literalDialect = table.dialect === 'sqlite' ? 'generic' : table.dialect;
  const { list, skipped } = writtenColumns(table, columns);
  const full = list.map(entry => ({
    ...entry,
    type: columns[entry.index].typeName,
    auto: columns[entry.index].auto === true,
    // an identity is read-only too, and whether it is written is the form's own business
    skip: entry.fixed
      || (columns[entry.index].readOnly === true && columns[entry.index].auto !== true),
  }));
  const keyColumns = full.filter(entry => entry.key).sort((a, b) => a.order - b.order);
  const keyed = table.columns !== null && keyColumns.length > 0
    && table.columns.filter(own => own.key).every(own => keyColumns.some(k => k.name === own.name));
  const writable = full.filter(entry => !entry.skip);
  const apart = NOT_COMPARED[table.dialect];
  const tested = keyed ? keyColumns
    : writable.filter(entry => !(apart && apart.test(entry.type)));
  const cutCells = new Set();
  const name = entry => catalogName([entry.name], table.style);

  const valueOf = (entry, r) => {
    const cell = rows[r][entry.index];
    if (cell === null || cell === undefined) {
      return 'NULL';
    }
    if (!isWhole(cell)) {
      cutCells.add(`${r}:${entry.index}`);
      return placeholder(entry.name, entry.type);
    }
    const kind = kindOf(cell, columns[entry.index].jdbcType, table.dialect);
    const value = typeof cell === 'object' ? cell.clipped : cell;
    return sqlLiteral(value, { kind, type: entry.type }, literalDialect);
  };

  const testsOf = r => (tested.length === 0 ? '<condition>' : tested.map((entry) => {
    const value = valueOf(entry, r);
    return value === 'NULL' ? `${name(entry)} IS NULL` : `${name(entry)} = ${value}`;
  }).join(' AND '));
  // tests that no database accepts, for a statement that must wait for another to be completed
  const heldTests = () => (tested.length === 0 ? '<condition>' : tested.map(
    entry => `${name(entry)} = ${placeholder(entry.name, entry.type)}`).join(' AND '));

  const insertColumns = {
    insert: writable,
    insertNoAuto: writable.filter(entry => !entry.auto),
    insertNoKey: writable.filter(entry => !entry.key),
  };
  const insertLine = (kind, r) => {
    const own = insertColumns[kind];
    const override = table.dialect === 'postgresql' && own.some(entry => entry.auto)
      ? ' OVERRIDING SYSTEM VALUE' : '';
    return own.length === 0
      ? `INSERT INTO ${table.name} (<columns>) VALUES (<values>);`
      : `INSERT INTO ${table.name} (${own.map(name).join(', ')})${override} VALUES (${
        own.map(entry => valueOf(entry, r)).join(', ')});`;
  };
  const deleteLine = (r, held = false) => `DELETE FROM ${table.name} WHERE ${
    held ? heldTests() : testsOf(r)};`;
  const insertWaits = r => insertColumns.insert.some(entry => !isWhole(rows[r][entry.index]));
  const updateLine = (r) => {
    const free = writable.filter(entry => !entry.auto && !(keyed && tested.includes(entry)));
    const set = free.length > 0 ? free : writable;
    const assigns = set.length === 0 ? '<column = value>'
      : set.map(entry => `${name(entry)} = ${valueOf(entry, r)}`).join(', ');
    return `UPDATE ${table.name} SET ${assigns} WHERE ${testsOf(r)};`;
  };

  const each = (make) => {
    const lines = [];
    rows.forEach((row, r) => lines.push(...make(r)));
    return lines.join('\n');
  };
  const matching = (head, tail) => {
    const tests = rows.map((row, r) => testsOf(r));
    if (tests.length === 0) {
      return '';
    }
    const body = tests.length === 1 ? tests[0]
      : tests.map(test => `(${test})`).join('\n   OR ');
    return `${head}WHERE ${body}${tail}`;
  };
  const refusal = () => {
    if (!keyed) {
      return { reason: 'noKey' };
    }
    const readOnly = new Set(full.filter(entry => entry.skip).map(entry => entry.name));
    const written = new Set(writable.map(entry => entry.name));
    const missing = table.columns.filter(own => own.fixed !== true && !readOnly.has(own.name)
      && !written.has(own.name)).map(own => own.name);
    return missing.length > 0 ? { reason: 'partial', missing } : null;
  };
  const refused = (list.length === 0 && { reason: 'noColumns' })
    || (form === 'deleteInsert' ? refusal() : null);
  const notes = {
    unknown: table.columns === null,
    loose: !keyed,
    cut: 0,
    skipped,
  };
  if (refused) {
    return { text: '', notes, refused };
  }
  let text = {
    insert: () => each(r => [insertLine('insert', r)]),
    insertNoAuto: () => each(r => [insertLine('insertNoAuto', r)]),
    insertNoKey: () => each(r => [insertLine('insertNoKey', r)]),
    delete: () => each(r => [deleteLine(r)]),
    deleteInsert: () => each(r => [deleteLine(r, insertWaits(r)), insertLine('insert', r)]),
    update: () => each(r => [updateLine(r)]),
    select: () => matching(`SELECT * FROM ${table.name}${rows.length > 1 ? '\n' : ' '}`, ';'),
    where: () => matching('', ''),
  }[form]();
  const inserts = {
    deleteInsert: 'insert', insert: 'insert', insertNoAuto: 'insertNoAuto', insertNoKey: 'insertNoKey',
  }[form];
  if (mssql && text !== '' && inserts && insertColumns[inserts].some(entry => entry.auto)) {
    text = `SET IDENTITY_INSERT ${table.name} ON;\n${text}\nSET IDENTITY_INSERT ${table.name} OFF;`;
  }
  return { text, notes: { ...notes, cut: cutCells.size }, refused: null };
};
