import { ROW_FORMS, rowSql } from '../src/lib/sqlconsole/row_sql';

// The rules that keep a copied statement from running and doing the wrong thing: a column is
// written only when it is known to be that column of the table, a value by its own nature, and
// DELETE and INSERT only for the whole row found by its whole key.
const STYLES = {
  mssql: { dialect: 'mssql', fold: 'none', quote: '[' },
  mysql: { dialect: 'mysql', fold: 'none', quote: '`' },
  postgresql: { dialect: 'postgresql', fold: 'lower', quote: '"' },
  sqlite: { dialect: 'sqlite', fold: 'none', quote: '"' },
};
const INT = { typeName: 'int', jdbcType: 4 };
const TEXT = { typeName: 'varchar', jdbcType: 12 };
const tableOf = (dialect, columns) => ({
  name: 't', dialect, style: STYLES[dialect], columns,
});
const own = (name, key = false, fixed = false) => ({ name, key, fixed });
const col = (name, base, extra) => ({
  name, plain: true, ...base, ...extra,
});
const write = (form, table, columns, rows) => rowSql(form, table, columns, rows);

describe('B1: a result column that is not plain', () => {
  const table = tableOf('postgresql', [own('id', true), own('a'), own('b')]);

  test('is never written nor tested, and is said to be left out', () => {
    const columns = [col('id', INT, { plain: false }), col('a', TEXT)];
    const out = write('delete', table, columns, [[1001, 'a1']]);
    expect(out.text).toBe('DELETE FROM t WHERE a = \'a1\';');
    expect(out.notes.skipped).toEqual(['id']);
    expect(out.notes.loose).toBe(true);
  });

  test('is left out of an UPDATE', () => {
    const columns = [col('id', INT), col('b', TEXT, { plain: false })];
    const out = write('update', table, columns, [[2, 'B2']]);
    expect(out.text).not.toMatch(/\bb =/);
    expect(out.notes.skipped).toEqual(['b']);
  });

  test('is left out when the table\'s columns are not known too', () => {
    const columns = [col('id', INT), col('a', TEXT, { plain: false })];
    const out = write('insert', tableOf('postgresql', null), columns, [[1, 'x']]);
    expect(out.text).toBe('INSERT INTO t (id) VALUES (1);');
    expect(out.notes.skipped).toEqual(['a']);
  });

  test('is a column whose plain flag is missing', () => {
    const out = write('insert', table, [{ name: 'id', ...INT }, col('a', TEXT)], [[1, 'x']]);
    expect(out.text).toBe('INSERT INTO t (a) VALUES (\'x\');');
  });
});

describe('B2: a value is written by its own nature', () => {
  const table = tableOf('mysql', [own('id', true), own('v')]);
  const one = (type, value) => write('insert', table, [col('id', INT), col('v', type)], [[1, value]]).text;

  test('a number is a number whatever its column is declared as', () => {
    expect(one({ typeName: 'BIT', jdbcType: -7 }, 5)).toBe('INSERT INTO t (id, v) VALUES (1, 5);');
    expect(one({ typeName: 'TINYINT', jdbcType: -7 }, -1)).toBe('INSERT INTO t (id, v) VALUES (1, -1);');
    expect(one({ typeName: 'YEAR', jdbcType: 91 }, 2024)).toBe('INSERT INTO t (id, v) VALUES (1, 2024);');
    expect(one({ typeName: 'VARCHAR', jdbcType: 12 }, 7)).toBe('INSERT INTO t (id, v) VALUES (1, 7);');
  });

  test('a number too big for JavaScript, read as text, is still a number in a BIT column', () => {
    expect(one({ typeName: 'BIT', jdbcType: -7 }, '18446744073709551615'))
      .toBe('INSERT INTO t (id, v) VALUES (1, 18446744073709551615);');
  });

  // measured on PostgreSQL 16: `00000101` written as a number is refused for a bit(8) column,
  // after the DELETE of its row has run
  test('a bit string of PostgreSQL stays a text: only MySQL\'s BIT travels as digits', () => {
    const pg = tableOf('postgresql', [own('id', true), own('v')]);
    const columns = [col('id', INT), col('v', { typeName: 'bit', jdbcType: -7 })];
    expect(write('insert', pg, columns, [[1, '00000101']]).text)
      .toBe('INSERT INTO t (id, v) VALUES (1, \'00000101\');');
  });

  test('a boolean is a boolean, and a text keeps the kind of its jdbc type', () => {
    const pg = tableOf('postgresql', [own('id', true), own('v')]);
    expect(write('insert', pg, [col('id', INT), col('v', { typeName: 'bool', jdbcType: 16 })],
      [[1, true]]).text).toBe('INSERT INTO t (id, v) VALUES (1, TRUE);');
    expect(one({ typeName: 'DATE', jdbcType: 91 }, '2024-01-02'))
      .toBe('INSERT INTO t (id, v) VALUES (1, \'2024-01-02\');');
  });

  test('a text in a column declared binary is text, and bytes are bytes', () => {
    expect(one({ typeName: 'VARBINARY', jdbcType: -3 }, 'abc')).toBe('INSERT INTO t (id, v) VALUES (1, \'abc\');');
    expect(one({ typeName: 'TEXT', jdbcType: 12 }, { clipped: 'AB', length: 1, binary: true }))
      .toBe('INSERT INTO t (id, v) VALUES (1, X\'AB\');');
  });
});

describe('B3: a column the database computes', () => {
  const table = tableOf('postgresql', [own('id', true), own('a'), own('g', false, true)]);
  const columns = [col('id', INT), col('a', INT), col('g', INT)];

  test('is out of INSERT lists and SETs', () => {
    expect(write('insert', table, columns, [[1, 5, 10]]).text).toBe('INSERT INTO t (id, a) VALUES (1, 5);');
    expect(write('update', table, columns, [[1, 5, 10]]).text).toBe('UPDATE t SET a = 5 WHERE id = 1;');
  });

  test('is out of a loose WHERE', () => {
    const loose = tableOf('postgresql', [own('a'), own('g', false, true)]);
    expect(write('where', loose, [col('a', INT), col('g', INT)], [[5, 10]]).text).toBe('WHERE a = 5');
  });

  test('does not hold back DELETE and INSERT of the whole row', () => {
    const out = write('deleteInsert', table, columns, [[1, 5, 10]]);
    expect(out.refused).toBeNull();
    expect(out.text).toBe('DELETE FROM t WHERE id = 1;\nINSERT INTO t (id, a) VALUES (1, 5);');
  });
});

describe('B4: DELETE and INSERT needs the whole key and the whole row', () => {
  const table = tableOf('postgresql', [own('id', true), own('a'), own('b')]);

  test('is refused for a row that lacks a column of the table, naming it', () => {
    const out = write('deleteInsert', table, [col('id', INT), col('a', TEXT)], [[1, 'a1']]);
    expect(out).toEqual({
      text: '', notes: expect.any(Object), refused: { reason: 'partial', missing: ['b'] },
    });
  });

  test('names what lacks in the table\'s order, a column left out as not plain among them', () => {
    const out = write('deleteInsert', tableOf('postgresql', [own('id', true), own('a'), own('b'), own('c')]),
      [col('id', INT), col('c', TEXT, { plain: false }), col('a', TEXT)], [[1, 'x', 'a1']]);
    expect(out.refused).toEqual({ reason: 'partial', missing: ['b', 'c'] });
  });

  test('is refused with noKey for a table with no key, a key not in the result, or no catalog', () => {
    const noKey = tableOf('postgresql', [own('r'), own('b')]);
    expect(write('deleteInsert', noKey, [col('r', INT), col('b', INT)], [[1, 1]]).refused)
      .toEqual({ reason: 'noKey' });
    expect(write('deleteInsert', table, [col('a', TEXT), col('b', TEXT)], [['a', 'b']]).refused)
      .toEqual({ reason: 'noKey' });
    expect(write('deleteInsert', tableOf('postgresql', null), [col('id', INT)], [[1]]).refused)
      .toEqual({ reason: 'noKey' });
  });

  test('says noKey first when the key and a column both lack', () => {
    const out = write('deleteInsert', table, [col('a', TEXT)], [['a']]);
    expect(out.refused).toEqual({ reason: 'noKey' });
    expect(out.text).toBe('');
  });

  test('does not count a column the driver calls read-only as lacking', () => {
    const mssql = tableOf('mssql', [own('id', true), own('rv'), own('calc')]);
    const columns = [col('id', INT), col('rv', { typeName: 'timestamp', jdbcType: -2 }, { readOnly: true })];
    const out = write('deleteInsert', mssql, columns, [[1, { clipped: '01', length: 1, binary: true }]]);
    expect(out.refused).toEqual({ reason: 'partial', missing: ['calc'] });
    const all = write('deleteInsert', mssql, [...columns, col('calc', INT, { readOnly: true })],
      [[1, { clipped: '01', length: 1, binary: true }, 3]]);
    expect(all.refused).toBeNull();
  });

  test('is written for the whole row by its whole key', () => {
    const out = write('deleteInsert', table, [col('id', INT), col('a', TEXT), col('b', TEXT)], [[1, 'a1', 'b1']]);
    expect(out.refused).toBeNull();
    expect(out.text).toBe('DELETE FROM t WHERE id = 1;\nINSERT INTO t (id, a, b) VALUES (1, \'a1\', \'b1\');');
  });

  test('no other form is refused', () => {
    const noKey = tableOf('postgresql', [own('r'), own('b')]);
    ROW_FORMS.filter(form => form !== 'deleteInsert').forEach((form) => {
      expect(write(form, noKey, [col('r', INT)], [[1]]).refused).toBeNull();
    });
  });
});

describe('D5: a result with no column of the table is refused, every form', () => {
  const keyed = tableOf('mssql', [own('id', true), own('note'), own('qty')]);
  const refusedFor = (table, columns) => ROW_FORMS.map(form => write(form, table, columns, [[1, 'a']]))
    .map(out => [out.text, out.refused]);
  const REFUSED = ROW_FORMS.map(() => ['', { reason: 'noColumns' }]);

  test('every column an alias or an expression', () => {
    const columns = [col('a', INT, { plain: false }), col('b', TEXT, { plain: false })];
    expect(refusedFor(keyed, columns)).toEqual(REFUSED);
    expect(refusedFor(tableOf('sqlite', null), columns)).toEqual(REFUSED);
  });

  test('every column plain but none of them a column of the table', () => {
    expect(refusedFor(keyed, [col('a', INT), col('b', TEXT)])).toEqual(REFUSED);
  });

  test('says what it left out', () => {
    const out = write('insert', keyed, [col('a', INT, { plain: false }), col('b', TEXT)], [[1, 'a']]);
    expect(out.notes.skipped).toEqual(['a', 'b']);
  });

  test('one column of the table is enough to write as before', () => {
    const columns = [col('a', INT, { plain: false }), col('note', TEXT)];
    expect(write('insert', keyed, columns, [[1, 'x']])).toEqual({
      text: 'INSERT INTO t (note) VALUES (N\'x\');',
      notes: {
        unknown: false, loose: true, cut: 0, skipped: ['a'],
      },
      refused: null,
    });
  });
});
