import { ROW_FORMS, rowSql } from '../src/lib/sqlconsole/row_sql';

const STYLES = {
  mssql: { dialect: 'mssql', fold: 'none', quote: '[' },
  mysql: { dialect: 'mysql', fold: 'none', quote: '`' },
  postgresql: { dialect: 'postgresql', fold: 'lower', quote: '"' },
  sqlite: { dialect: 'sqlite', fold: 'none', quote: '"' },
  generic: { dialect: 'generic', fold: 'none', quote: '"' },
};
const INT = { typeName: 'int', jdbcType: 4 };
const TEXT = { typeName: 'varchar', jdbcType: 12 };

const tableOf = (dialect, columns, name = 'orders') => ({
  name, dialect, style: STYLES[dialect], columns,
});
const own = (name, key = false) => ({ name, key });
const col = (name, base, extra) => ({ name, plain: true, ...base, ...extra });

const ORDERS = [own('id', true), own('note'), own('qty')];
const orderColumns = [col('id', INT, { auto: true }), col('note', TEXT), col('qty', INT)];
const row = [7, 'it\'s', 3];

const sql = (form, table, columns, rows) => rowSql(form, table, columns, rows);
const text = (form, table, columns, rows) => sql(form, table, columns, rows).text;
const mssql = tableOf('mssql', ORDERS);

describe('R7: the eight forms on one keyed row of SQL Server', () => {
  const run = form => text(form, mssql, orderColumns, [row]);

  test('lists them in the order of the menu', () => {
    expect(ROW_FORMS).toEqual(['insert', 'insertNoAuto', 'insertNoKey', 'delete', 'deleteInsert',
      'update', 'select', 'where']);
  });

  test('insert writes every column, wrapped for the identity key (R9)', () => {
    expect(run('insert')).toBe([
      'SET IDENTITY_INSERT orders ON;',
      'INSERT INTO orders (id, note, qty) VALUES (7, N\'it\'\'s\', 3);',
      'SET IDENTITY_INSERT orders OFF;',
    ].join('\n'));
  });

  test('insertNoAuto leaves out the auto column and is not wrapped', () => {
    expect(run('insertNoAuto')).toBe('INSERT INTO orders (note, qty) VALUES (N\'it\'\'s\', 3);');
  });

  test('insertNoKey leaves out the key columns and is not wrapped', () => {
    expect(run('insertNoKey')).toBe('INSERT INTO orders (note, qty) VALUES (N\'it\'\'s\', 3);');
  });

  test('delete tests the key', () => {
    expect(run('delete')).toBe('DELETE FROM orders WHERE id = 7;');
  });

  test('deleteInsert is the delete line, then the insert line, in one identity wrap', () => {
    expect(run('deleteInsert')).toBe([
      'SET IDENTITY_INSERT orders ON;',
      'DELETE FROM orders WHERE id = 7;',
      'INSERT INTO orders (id, note, qty) VALUES (7, N\'it\'\'s\', 3);',
      'SET IDENTITY_INSERT orders OFF;',
    ].join('\n'));
  });

  test('update sets what is neither the key nor auto', () => {
    expect(run('update')).toBe('UPDATE orders SET note = N\'it\'\'s\', qty = 3 WHERE id = 7;');
  });

  test('select and where test the key', () => {
    expect(run('select')).toBe('SELECT * FROM orders WHERE id = 7;');
    expect(run('where')).toBe('WHERE id = 7');
  });
});

describe('R7: insert, update and where on other dialects', () => {
  const plain = orderColumns.map(c => ({ ...c, auto: false }));
  const plainRow = [7, 'it\'s', 3];
  const cases = [
    ['mysql', 'INSERT INTO orders (id, note, qty) VALUES (7, \'it\'\'s\', 3);'],
    ['postgresql', 'INSERT INTO orders (id, note, qty) VALUES (7, \'it\'\'s\', 3);'],
    ['sqlite', 'INSERT INTO orders (id, note, qty) VALUES (7, \'it\'\'s\', 3);'],
  ];
  test.each(cases)('%s', (dialect, insert) => {
    const table = tableOf(dialect, ORDERS);
    const give = form => text(form, table, plain, [plainRow]);
    expect(give('insert')).toBe(insert);
    expect(give('update')).toBe('UPDATE orders SET note = \'it\'\'s\', qty = 3 WHERE id = 7;');
    expect(give('where')).toBe('WHERE id = 7');
  });

  test('MySQL quotes a reserved word with backticks', () => {
    const table = tableOf('mysql', [own('key', true)]);
    expect(text('where', table, [col('key', INT)], [[1]])).toBe('WHERE `key` = 1');
  });

  test('PostgreSQL writes a boolean as TRUE and a binary value as decode', () => {
    const table = tableOf('postgresql', [own('id', true), own('on'), own('b')]);
    const columns = [col('id', INT), col('on', { typeName: 'bool', jdbcType: -7 }),
      col('b', { typeName: 'bytea', jdbcType: -2 })];
    expect(text('insert', table, columns, [[1, true, { clipped: 'AB', length: 1, binary: true }]]))
      .toBe('INSERT INTO orders (id, "on", b) VALUES (1, TRUE, decode(\'AB\', \'hex\'));');
  });
});

describe('R1: which result columns are written', () => {
  test('keeps the result order and writes the table\'s spelling when the case differs', () => {
    const table = tableOf('mysql', [own('Id', true), own('Note')]);
    const columns = [col('note', TEXT), col('ID', INT)];
    const out = sql('insert', table, columns, [['n', 1]]);
    expect(out.text).toBe('INSERT INTO orders (Note, Id) VALUES (\'n\', 1);');
    expect(out.notes.skipped).toEqual([]);
  });

  test('prefers an exact name over a case-insensitive one', () => {
    const table = tableOf('mysql', [own('id', true), own('ID')]);
    expect(text('insert', table, [col('ID', INT)], [[1]])).toBe('INSERT INTO orders (ID) VALUES (1);');
  });

  test('skips a column that matches none and says so, an alias or a computed one', () => {
    const table = tableOf('mssql', ORDERS);
    const columns = [col('id', INT), col('total', INT), col('note', TEXT)];
    const out = sql('insert', table, columns, [[1, 99, 'a']]);
    expect(out.text).toBe('INSERT INTO orders (id, note) VALUES (1, N\'a\');');
    expect(out.notes.skipped).toEqual(['total']);
  });

  test('skips a case match that is ambiguous', () => {
    const table = tableOf('mysql', [own('a'), own('A')]);
    const out = sql('insert', table, [col('a', INT), col('A', INT), col('A', INT)], [[1, 2, 3]]);
    expect(out.text).toBe('INSERT INTO orders (a, A) VALUES (1, 2);');
  });

  test('takes the first of two result columns for one table column', () => {
    const table = tableOf('sqlite', [own('id', true)]);
    const out = sql('insert', table, [col('id', INT), col('ID', INT)], [[1, 2]]);
    expect(out.text).toBe('INSERT INTO orders (id) VALUES (1);');
  });

  test('uses the result\'s own names, the first of each, when the columns are not known', () => {
    const table = tableOf('sqlite', null);
    const out = sql('insert', table, [col('a', INT), col('b', INT), col('a', INT)], [[1, 2, 3]]);
    expect(out.text).toBe('INSERT INTO orders (a, b) VALUES (1, 2);');
    expect(out.notes).toEqual({
      unknown: true, loose: true, cut: 0, skipped: [],
    });
  });

  test('writes a name that needs quotes in the style of the table', () => {
    const table = tableOf('postgresql', [own('Order No', true), own('select')]);
    const columns = [col('Order No', INT), col('select', INT)];
    expect(text('where', table, columns, [[5, 6]])).toBe('WHERE "Order No" = 5');
    expect(text('insert', table, columns, [[5, 6]]))
      .toBe('INSERT INTO orders ("Order No", "select") VALUES (5, 6);');
  });
});

describe('R2: columns no statement can write', () => {
  // as the SQL Server driver marks them: an identity, a computed column and a rowversion are all
  // read-only; the identity is also auto and is the forms' own business
  const table = tableOf('mssql', [own('id', true), own('note'), own('calc'), own('rv')]);
  const columns = [col('id', INT, { auto: true, readOnly: true }), col('note', TEXT),
    col('calc', INT, { readOnly: true }),
    col('rv', { typeName: 'timestamp', jdbcType: -2 }, { readOnly: true })];
  const given = [[1, 'a', 2, { clipped: '0000000000000001', length: 8, binary: true }]];

  test('a read-only column that is not auto is out of every insert list and every set', () => {
    expect(text('insertNoAuto', table, columns, given)).toBe('INSERT INTO orders (note) VALUES (N\'a\');');
    expect(text('insert', table, columns, given)).toContain('INSERT INTO orders (id, note) VALUES (1, N\'a\');');
    expect(text('update', table, columns, given)).toBe('UPDATE orders SET note = N\'a\' WHERE id = 1;');
  });

  test('it is out of a loose where', () => {
    const none = tableOf('mssql', [own('id'), own('note'), own('calc'), own('rv')]);
    expect(text('where', none, columns, given)).toBe('WHERE id = 1 AND note = N\'a\'');
  });

  test('a key that is read-only is still what a keyed where tests', () => {
    const keyed = tableOf('mssql', [own('calc', true), own('note')]);
    expect(text('delete', keyed, [columns[1], columns[2]], [['a', 2]])).toBe('DELETE FROM orders WHERE calc = 2;');
  });

  test('a type name says nothing: only the driver\'s word counts', () => {
    const plain = [col('id', INT), col('rv', { typeName: 'timestamp', jdbcType: 93 })];
    const pg = tableOf('postgresql', [own('id', true), own('rv')]);
    expect(text('insert', pg, plain, [[1, '2024-01-02 03:04:05']]))
      .toBe('INSERT INTO orders (id, rv) VALUES (1, \'2024-01-02 03:04:05\');');
  });
});

describe('R3 and R4: keyed and loose', () => {
  test('a composite key is tested in the table\'s order, not the result\'s', () => {
    const table = tableOf('sqlite', [own('b', true), own('a', true), own('v')]);
    const columns = [col('a', INT), col('v', INT), col('b', INT)];
    const out = sql('where', table, columns, [[1, 2, 3]]);
    expect(out.text).toBe('WHERE b = 3 AND a = 1');
    expect(out.notes.loose).toBe(false);
  });

  test('a table with no key is loose: every column is tested, a TEXT one too', () => {
    const table = tableOf('sqlite', [own('a'), own('t')]);
    const columns = [col('a', INT), col('t', { typeName: 'TEXT', jdbcType: 12 })];
    const out = sql('delete', table, columns, [[1, 'x']]);
    expect(out.text).toBe('DELETE FROM orders WHERE a = 1 AND t = \'x\';');
    expect(out.notes.loose).toBe(true);
  });

  test('a key column missing from the result makes the row loose', () => {
    const table = tableOf('sqlite', [own('id', true), own('a'), own('b')]);
    const out = sql('where', table, [col('a', INT), col('b', INT)], [[1, 2]]);
    expect(out.text).toBe('WHERE a = 1 AND b = 2');
    expect(out.notes.loose).toBe(true);
  });

  test('a composite key with one column missing is loose', () => {
    const table = tableOf('sqlite', [own('x', true), own('y', true), own('a')]);
    const out = sql('where', table, [col('x', INT), col('a', INT)], [[1, 2]]);
    expect(out.text).toBe('WHERE x = 1 AND a = 2');
    expect(out.notes.loose).toBe(true);
  });

  // a WHERE that leaves a column out matches more rows than the one copied, so only the types
  // that the database cannot compare with `=` are left out, each dialect its own
  test('leaves out of a loose where only what the dialect cannot compare', () => {
    const loose = (dialect, types) => {
      const table = tableOf(dialect, types.map((type, i) => own(`c${i}`)));
      const columns = types.map((type, i) => col(`c${i}`, { typeName: type, jdbcType: 12 }));
      return text('where', table, columns, [types.map(() => 'x')]);
    };
    expect(loose('postgresql', ['text', 'json', 'jsonb', 'xml', 'varchar']))
      .toBe('WHERE c0 = \'x\' AND c2 = \'x\' AND c4 = \'x\'');
    expect(loose('mssql', ['text', 'ntext', 'image', 'xml', 'varchar', 'geography']))
      .toBe('WHERE c4 = N\'x\'');
    expect(loose('mysql', ['text', 'longtext', 'json'])).toBe('WHERE c0 = \'x\' AND c1 = \'x\' AND c2 = \'x\'');
    expect(loose('sqlite', ['TEXT', 'BLOB'])).toBe('WHERE c0 = \'x\' AND c1 = \'x\'');
  });

  test('writes <condition> when nothing can be tested', () => {
    const table = tableOf('postgresql', [own('doc')]);
    const columns = [col('doc', { typeName: 'json', jdbcType: 1111 })];
    expect(text('where', table, columns, [['{}']])).toBe('WHERE <condition>');
    expect(text('delete', table, columns, [['{}']])).toBe('DELETE FROM orders WHERE <condition>;');
  });

  test('with no columns known every column is tested and the row is loose', () => {
    const out = sql('where', tableOf('mysql', null), [col('a', INT), col('b', TEXT)], [[1, 'x']]);
    expect(out.text).toBe('WHERE a = 1 AND b = \'x\'');
    expect(out.notes).toEqual({
      unknown: true, loose: true, cut: 0, skipped: [],
    });
  });
});

describe('R5: a value', () => {
  const kinds = (types, values) => {
    const table = tableOf('mssql', types.map(([n]) => own(n)));
    const columns = types.map(([n, typeName, jdbcType]) => col(n, { typeName, jdbcType }));
    return text('insert', table, columns, [values]);
  };

  test('is NULL for a null and IS NULL in a where (R6)', () => {
    const table = tableOf('mssql', [own('id', true), own('note')]);
    const columns = [col('id', INT), col('note', TEXT)];
    expect(text('insert', table, columns, [[1, null]])).toBe('INSERT INTO orders (id, note) VALUES (1, NULL);');
    const nulls = tableOf('mssql', [own('id'), own('note')]);
    expect(text('where', nulls, columns, [[1, null]])).toBe('WHERE id = 1 AND note IS NULL');
  });

  test('follows the kind of the jdbc type', () => {
    expect(kinds([['b', 'bit', -7]], [true])).toBe('INSERT INTO orders (b) VALUES (1);');
    expect(kinds([['n', 'decimal', 3]], ['12.50'])).toBe('INSERT INTO orders (n) VALUES (12.50);');
    expect(kinds([['n', 'bigint', -5]], ['9007199254740993'])).toBe('INSERT INTO orders (n) VALUES (9007199254740993);');
    expect(kinds([['d', 'date', 91]], ['2024-01-02'])).toBe('INSERT INTO orders (d) VALUES (\'20240102\');');
    expect(kinds([['t', 'datetime2', 93]], ['2024-01-02 03:04:05.123']))
      .toBe('INSERT INTO orders (t) VALUES (\'2024-01-02T03:04:05.123\');');
    expect(kinds([['t', 'time', 92]], ['03:04:05'])).toBe('INSERT INTO orders (t) VALUES (\'03:04:05\');');
    expect(kinds([['s', 'nvarchar', -9]], ['x'])).toBe('INSERT INTO orders (s) VALUES (N\'x\');');
  });

  test('keeps a datetime with an offset as text, since no dialect reads it as a datetime', () => {
    expect(kinds([['t', 'datetimeoffset', 93]], ['2024-01-02 03:04:05 +08:00']))
      .toBe('INSERT INTO orders (t) VALUES (N\'2024-01-02 03:04:05 +08:00\');');
  });

  test('writes a whole binary value from its hex', () => {
    expect(kinds([['b', 'varbinary', -3]], [{ clipped: 'DEADBEEF', length: 4, binary: true }]))
      .toBe('INSERT INTO orders (b) VALUES (0xDEADBEEF);');
  });

  test('writes a clipped text and a clipped binary value as a placeholder and counts them', () => {
    const table = tableOf('mssql', [own('id', true), own('doc'), own('b')]);
    const columns = [col('id', INT), col('doc', { typeName: 'nvarchar', jdbcType: -9 }),
      col('b', { typeName: 'varbinary', jdbcType: -3 })];
    const out = sql('insert', table, columns, [[1, { clipped: 'abc', length: 9000 },
      { clipped: 'AB', length: 100, binary: true }]]);
    expect(out.text).toBe('INSERT INTO orders (id, doc, b) VALUES (1, <doc nvarchar>, <b varbinary>);');
    expect(out.notes.cut).toBe(2);
  });

  test('counts a clipped value once even when the form writes it twice', () => {
    const table = tableOf('sqlite', [own('id', true), own('doc')]);
    const columns = [col('id', INT), col('doc', TEXT)];
    const out = sql('deleteInsert', table, columns, [[{ clipped: 'ab', length: 5 }, 'x']]);
    expect(out.text).toBe('DELETE FROM orders WHERE id = <id int>;\nINSERT INTO orders (id, doc) VALUES (<id int>, \'x\');');
    expect(out.notes.cut).toBe(1);
  });

  test('takes a text clipped to its whole length as whole', () => {
    expect(kinds([['s', 'varchar', 12]], [{ clipped: 'abc', length: 3 }]))
      .toBe('INSERT INTO orders (s) VALUES (N\'abc\');');
  });

  test('writes bytes as bytes and text as text whatever the column is declared as (SQLite)', () => {
    const table = tableOf('sqlite', [own('t'), own('b')]);
    const columns = [col('t', TEXT), col('b', { typeName: 'BLOB', jdbcType: 2004 })];
    expect(text('insert', table, columns, [[{ clipped: 'A1B2', length: 2, binary: true }, 'abc']]))
      .toBe('INSERT INTO orders (t, b) VALUES (X\'A1B2\', \'abc\');');
  });

  test('gives sqlite the generic literals', () => {
    const table = tableOf('sqlite', [own('b'), own('t')]);
    const columns = [col('b', { typeName: 'BOOLEAN', jdbcType: 16 }), col('t', TEXT)];
    expect(text('insert', table, columns, [[true, 'x']])).toBe('INSERT INTO orders (b, t) VALUES (1, \'x\');');
  });
});

describe('R7: no column left, update fallback', () => {
  test('an insert with no column left keeps the placeholders of the tree', () => {
    const table = tableOf('sqlite', [own('id', true)]);
    expect(text('insertNoKey', table, [col('id', INT)], [[1]]))
      .toBe('INSERT INTO orders (<columns>) VALUES (<values>);');
  });

  test('insertNoKey with the columns unknown leaves out nothing more', () => {
    expect(text('insertNoKey', tableOf('sqlite', null), [col('id', INT)], [[1]]))
      .toBe('INSERT INTO orders (id) VALUES (1);');
  });

  test('update of a table that is all key sets the written columns', () => {
    const table = tableOf('sqlite', [own('a', true), own('b', true)]);
    expect(text('update', table, [col('a', INT), col('b', INT)], [[1, 2]]))
      .toBe('UPDATE orders SET a = 1, b = 2 WHERE a = 1 AND b = 2;');
  });

  test('update leaves out auto columns, and falls back to them when nothing else is left', () => {
    const table = tableOf('sqlite', [own('id', true)]);
    expect(text('update', table, [col('id', INT, { auto: true })], [[1]]))
      .toBe('UPDATE orders SET id = 1 WHERE id = 1;');
  });

  test('update of a loose row keeps the columns that the where tests', () => {
    const table = tableOf('sqlite', [own('a'), own('b')]);
    expect(text('update', table, [col('a', INT), col('b', INT)], [[1, 2]]))
      .toBe('UPDATE orders SET a = 1, b = 2 WHERE a = 1 AND b = 2;');
  });
});

describe('R10: PostgreSQL identity', () => {
  const pg = tableOf('postgresql', ORDERS);

  test('an insert that names an auto column overrides the system value', () => {
    expect(text('insert', pg, orderColumns, [row]))
      .toBe('INSERT INTO orders (id, note, qty) OVERRIDING SYSTEM VALUE VALUES (7, \'it\'\'s\', 3);');
    expect(text('deleteInsert', pg, orderColumns, [row]).split('\n')[1])
      .toBe('INSERT INTO orders (id, note, qty) OVERRIDING SYSTEM VALUE VALUES (7, \'it\'\'s\', 3);');
  });

  test('not when no auto column is named, and not on other dialects', () => {
    expect(text('insertNoAuto', pg, orderColumns, [row])).toBe('INSERT INTO orders (note, qty) VALUES (\'it\'\'s\', 3);');
    expect(text('insert', tableOf('mysql', ORDERS), orderColumns, [row])).not.toMatch(/OVERRIDING/);
    expect(text('insert', tableOf('sqlite', ORDERS), orderColumns, [row])).not.toMatch(/OVERRIDING/);
  });
});

describe('R11: a row of deleteInsert whose insert cannot run', () => {
  // elsewhere than SQL Server each line is a statement of its own: the DELETE would run and the
  // INSERT after it would stop at its placeholder, and the row would be gone
  test('its delete cannot run either: what it tests stands as placeholders', () => {
    const table = tableOf('sqlite', [own('id', true), own('doc')]);
    const columns = [col('id', INT), col('doc', TEXT)];
    const out = sql('deleteInsert', table, columns, [[1, { clipped: 'ab', length: 50000 }], [2, 'whole']]);
    expect(out.text).toBe([
      'DELETE FROM orders WHERE id = <id int>;',
      'INSERT INTO orders (id, doc) VALUES (1, <doc varchar>);',
      'DELETE FROM orders WHERE id = 2;',
      'INSERT INTO orders (id, doc) VALUES (2, \'whole\');',
    ].join('\n'));
    expect(out.notes.cut).toBe(1);
  });

  test('a plain delete of the same row runs: it loses nothing that an insert would put back', () => {
    const table = tableOf('sqlite', [own('id', true), own('doc')]);
    const columns = [col('id', INT), col('doc', TEXT)];
    expect(text('delete', table, columns, [[1, { clipped: 'ab', length: 50000 }]]))
      .toBe('DELETE FROM orders WHERE id = 1;');
  });
});

describe('R8: several rows', () => {
  const table = tableOf('sqlite', [own('id', true), own('v')]);
  const columns = [col('id', INT), col('v', TEXT)];
  const rows = [[1, 'a'], [2, 'b']];
  const lines = form => text(form, table, columns, rows).split('\n');

  test('insert, delete and update write one line per row', () => {
    expect(lines('insert')).toEqual([
      'INSERT INTO orders (id, v) VALUES (1, \'a\');', 'INSERT INTO orders (id, v) VALUES (2, \'b\');']);
    expect(lines('insertNoAuto')).toHaveLength(2);
    expect(lines('insertNoKey')).toEqual([
      'INSERT INTO orders (v) VALUES (\'a\');', 'INSERT INTO orders (v) VALUES (\'b\');']);
    expect(lines('delete')).toEqual(['DELETE FROM orders WHERE id = 1;', 'DELETE FROM orders WHERE id = 2;']);
    expect(lines('update')).toEqual([
      'UPDATE orders SET v = \'a\' WHERE id = 1;', 'UPDATE orders SET v = \'b\' WHERE id = 2;']);
  });

  test('deleteInsert writes two lines per row, in order', () => {
    expect(lines('deleteInsert')).toEqual([
      'DELETE FROM orders WHERE id = 1;', 'INSERT INTO orders (id, v) VALUES (1, \'a\');',
      'DELETE FROM orders WHERE id = 2;', 'INSERT INTO orders (id, v) VALUES (2, \'b\');']);
  });

  test('select and where are one statement, each row in brackets', () => {
    expect(text('select', table, columns, rows))
      .toBe('SELECT * FROM orders\nWHERE (id = 1)\n   OR (id = 2);');
    expect(text('where', table, columns, rows)).toBe('WHERE (id = 1)\n   OR (id = 2)');
    expect(text('where', table, columns, rows.slice(0, 1))).toBe('WHERE id = 1');
  });

  test('is an empty text for no rows', () => {
    ROW_FORMS.forEach(form => expect(text(form, table, columns, [])).toBe(''));
  });

  test('has no trailing line break', () => {
    ROW_FORMS.forEach(form => expect(text(form, table, columns, rows)).not.toMatch(/\n$/));
  });
});

describe('R9: SQL Server identity', () => {
  const rows = [[1, 'a', 1], [2, 'b', 2]];

  test('wraps the text once for several rows', () => {
    const out = text('insert', mssql, orderColumns, rows).split('\n');
    expect(out[0]).toBe('SET IDENTITY_INSERT orders ON;');
    expect(out).toHaveLength(4);
    expect(out[3]).toBe('SET IDENTITY_INSERT orders OFF;');
  });

  test('wraps deleteInsert once, delete and insert lines inside', () => {
    const out = text('deleteInsert', mssql, orderColumns, rows).split('\n');
    expect(out).toHaveLength(6);
    expect(out.filter(line => /IDENTITY_INSERT/.test(line))).toHaveLength(2);
  });

  test('does not wrap insertNoAuto, delete, update, select, where', () => {
    ['insertNoAuto', 'delete', 'update', 'select', 'where'].forEach(
      form => expect(text(form, mssql, orderColumns, rows)).not.toMatch(/IDENTITY_INSERT/));
  });

  test('does not wrap when no insert names an auto column', () => {
    const columns = [col('id', INT), col('note', TEXT), col('qty', INT)];
    expect(text('insert', mssql, columns, rows)).not.toMatch(/IDENTITY_INSERT/);
  });

  test('does not wrap other dialects', () => {
    const table = tableOf('postgresql', ORDERS);
    expect(text('insert', table, orderColumns, rows)).not.toMatch(/IDENTITY_INSERT/);
  });

  test('wraps insertNoKey when an auto column is not the key', () => {
    const table = tableOf('mssql', [own('id', true), own('seq'), own('note')]);
    const columns = [col('id', INT), col('seq', INT, { auto: true }), col('note', TEXT)];
    expect(text('insertNoKey', table, columns, [[1, 5, 'a']])).toBe([
      'SET IDENTITY_INSERT orders ON;', 'INSERT INTO orders (seq, note) VALUES (5, N\'a\');',
      'SET IDENTITY_INSERT orders OFF;'].join('\n'));
  });
});

describe('D5: a result with no column of the table is refused, every form', () => {
  const refusedFor = (table, columns) => ROW_FORMS.map(form => sql(form, table, columns, [[1, 'a']]))
    .map(out => [out.text, out.refused]);
  const REFUSED = ROW_FORMS.map(() => ['', { reason: 'noColumns' }]);

  test('every column an alias or an expression', () => {
    const columns = [col('a', INT, { plain: false }), col('b', TEXT, { plain: false })];
    expect(refusedFor(mssql, columns)).toEqual(REFUSED);
    expect(refusedFor(tableOf('sqlite', null), columns)).toEqual(REFUSED);
  });

  test('every column plain but none of them a column of the table', () => {
    expect(refusedFor(mssql, [col('a', INT), col('b', TEXT)])).toEqual(REFUSED);
  });

  test('says what it left out', () => {
    const out = sql('insert', mssql, [col('a', INT, { plain: false }), col('b', TEXT)], [[1, 'a']]);
    expect(out.notes.skipped).toEqual(['a', 'b']);
  });

  test('one column of the table is enough to write as before', () => {
    const columns = [col('a', INT, { plain: false }), col('note', TEXT)];
    expect(sql('insert', mssql, columns, [[1, 'x']])).toEqual({
      text: 'INSERT INTO orders (note) VALUES (N\'x\');',
      notes: {
        unknown: false, loose: true, cut: 0, skipped: ['a'],
      },
      refused: null,
    });
  });
});
