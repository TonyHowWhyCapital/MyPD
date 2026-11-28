import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { startRun } from '../src/lib/sqlconsole/run';
import { toUnits } from '../src/lib/sqlconsole/units';
import { acquire, resetCatalogs } from '../src/lib/sqlconsole/catalog/store';
import { originOf, writeRows } from '../src/app/container/sqlconsole/rowSql';
import {
  cleanUp, connOf, hasJava, hasSqlite, live, shellOf, sqliteConn, targetOf, work, PROJECT,
} from './sqlconsole_catalog_live';

// The findings of the review of the copied row statements, each as it was reproduced: a statement
// written through the whole path of the tab (the statement's table, the catalog read by the real
// tool, the driver's own word) and run on the database it came from. Runs only when MYPD_TD_PW
// holds the password of the throwaway containers and one is up; SQLite needs only Java and the
// sqlite3 command. Everything it makes is named mypdfix_ and is dropped at the end.
jest.setTimeout(600000);
afterAll(() => {
  resetCatalogs();
  cleanUp();
});

const planOf = (dialect, conn, text) => ({
  units: toUnits({ text }, dialect),
  dialect,
  conn: {
    key: conn.defKey, name: dialect, host: '', database: '',
  },
  database: '',
  maxRows: 100,
  scope: 'all',
  text,
  subject: null,
});

const run = async (dialect, conn, text) => {
  const plan = planOf(dialect, conn, text);
  const outcome = await startRun(plan, { dataSource: {}, config: {}, conn }).promise;
  const items = outcome.units.reduce((all, unit) => all.concat(unit.items), []);
  const errors = items.filter(i => i.kind === 'error').map(i => `${i.code}: ${i.message}`)
    .concat(outcome.stop.reason === 'refused' ? [`refused: ${outcome.stop.error.message}`] : []);
  return { plan, errors, sets: items.filter(i => i.kind === 'rows') };
};

const each = async (dialect, conn, statements) => {
  const errors = [];
  for (let i = 0; i < statements.length; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    errors.push(...(await run(dialect, conn, statements[i])).errors);
  }
  return errors;
};

// A dialect's fixtures made before its catalog is first read, and a writer of its rows. Jest
// runs the hooks of a skipped block too: without a container there is nothing to make.
const withDatabase = (dialect, conn, fixtures) => {
  const ctx = { catalog: null };
  let release = () => {};
  beforeAll(async () => {
    if (!conn) {
      return;
    }
    expect(await each(dialect, conn, [...fixtures.down, ...fixtures.up])).toEqual([]);
    const target = targetOf(conn);
    release = acquire(target, PROJECT);
    ctx.catalog = { key: target.key, shell: shellOf(conn) };
  });
  afterAll(async () => {
    release();
    if (conn) {
      await each(dialect, conn, fixtures.down);
    }
  });
  ctx.query = async (sql) => {
    const answer = await run(dialect, conn, sql);
    expect(answer.errors).toEqual([]);
    return { plan: answer.plan, item: answer.sets[0] };
  };
  ctx.write = async (form, sql, pick = rows => rows) => {
    const { plan, item } = await ctx.query(sql);
    const written = await writeRows(form, {
      origin: originOf(plan, 0, 0, 1), dialect, columns: item.columns, rows: pick(item.rows),
    }, ctx.catalog);
    expect(written.failure).toBeNull();
    return written;
  };
  ctx.runs = async (text) => {
    expect((await run(dialect, conn, text)).errors).toEqual([]);
  };
  ctx.values = async sql => (await ctx.query(sql)).item.rows;
  return ctx;
};

const describeOn = dialect => (live.includes(dialect) ? describe : describe.skip);
const connFor = dialect => (live.includes(dialect) ? connOf(dialect) : null);

const GENERATED = {
  postgresql: 'CREATE TABLE mypdfix_g (id int PRIMARY KEY, a int, g int GENERATED ALWAYS AS (a * 2) STORED)',
  mysql: 'CREATE TABLE mypdfix_g (id int PRIMARY KEY, a int, g int AS (a * 2) STORED)',
};

describeOn('postgresql')('the review on PostgreSQL', () => {
  const db = withDatabase('postgresql', connFor('postgresql'), {
    up: [
      'CREATE TABLE mypdfix_p (id int PRIMARY KEY, a text, b text)',
      "INSERT INTO mypdfix_p VALUES (1, 'a1', 'b1'), (2, 'a2', 'b2'), (1001, 'other', 'b1001')",
      GENERATED.postgresql,
      'INSERT INTO mypdfix_g (id, a) VALUES (1, 5)',
      'CREATE TABLE mypdfix_nokey (r real, b int)',
      'INSERT INTO mypdfix_nokey VALUES (0.1, 1)',
    ],
    down: ['DROP TABLE IF EXISTS mypdfix_p', 'DROP TABLE IF EXISTS mypdfix_g',
      'DROP TABLE IF EXISTS mypdfix_nokey'],
  });

  test('B1: DELETE and INSERT of a partial row is refused, naming what it lacks', async () => {
    const partial = await db.write('deleteInsert', 'SELECT id, a FROM mypdfix_p WHERE id = 1');
    expect(partial.refused).toEqual({ reason: 'partial', missing: ['b'] });
    expect(partial.text).toBe('');
    const whole = await db.write('deleteInsert', 'SELECT * FROM mypdfix_p WHERE id = 1');
    expect(whole.refused).toBeNull();
    await db.runs(whole.text);
    expect(await db.values('SELECT * FROM mypdfix_p WHERE id = 1')).toEqual([[1, 'a1', 'b1']]);
  });

  test('B2: an expression under the name of a key column is not written as that column', async () => {
    const shifted = await db.write('delete', 'SELECT id + 1000 AS id, a FROM mypdfix_p WHERE id = 1');
    expect(shifted.text).not.toMatch(/\bid\b/);
    expect(shifted.notes.skipped).toEqual(['id']);
    await db.runs(shifted.text);
    expect(await db.values('SELECT id FROM mypdfix_p WHERE id = 1001')).toEqual([[1001]]);
    await db.runs("INSERT INTO mypdfix_p VALUES (1, 'a1', 'b1') ON CONFLICT (id) DO NOTHING");
  });

  test('B2: an expression under the name of a column is not written back by an UPDATE', async () => {
    const upper = await db.write('update', 'SELECT id, upper(b) AS b FROM mypdfix_p WHERE id = 2');
    expect(upper.text).not.toMatch(/\bb =/);
    await db.runs(upper.text);
    expect(await db.values('SELECT b FROM mypdfix_p WHERE id = 2')).toEqual([['b2']]);
  });

  test('B4: DELETE and INSERT of a row with a generated column puts the row back', async () => {
    const written = await db.write('deleteInsert', 'SELECT * FROM mypdfix_g');
    await db.runs(written.text);
    expect(await db.values('SELECT id, a, g FROM mypdfix_g')).toEqual([[1, 5, 10]]);
    expect(written.refused).toBeNull();
  });

  test('M1: DELETE and INSERT of a table with no key is refused', async () => {
    const written = await db.write('deleteInsert', 'SELECT * FROM mypdfix_nokey');
    expect(written.refused).toEqual({ reason: 'noKey' });
    expect(written.text).toBe('');
  });
});

describeOn('mysql')('the review on MySQL', () => {
  const db = withDatabase('mysql', connFor('mysql'), {
    up: [
      'CREATE TABLE mypdfix_tiny (id int PRIMARY KEY, flag tinyint(1))',
      'INSERT INTO mypdfix_tiny VALUES (1, 5), (2, -1)',
      'CREATE TABLE mypdfix_bit (id int PRIMARY KEY, b bit(8))',
      "INSERT INTO mypdfix_bit VALUES (1, b'00000101')",
      GENERATED.mysql,
      'INSERT INTO mypdfix_g (id, a) VALUES (1, 5)',
      'CREATE TABLE mypdfix_y (id int PRIMARY KEY, y YEAR)',
      'INSERT INTO mypdfix_y VALUES (1, 2024)',
    ],
    down: ['DROP TABLE IF EXISTS mypdfix_tiny', 'DROP TABLE IF EXISTS mypdfix_bit',
      'DROP TABLE IF EXISTS mypdfix_g', 'DROP TABLE IF EXISTS mypdfix_y'],
  });
  const stored = async () => [
    ...(await db.values('SELECT flag + 0 FROM mypdfix_tiny ORDER BY id')).map(r => Number(r[0])),
    ...(await db.values('SELECT b + 0 FROM mypdfix_bit')).map(r => Number(r[0])),
  ];

  test('B3: tinyint(1) and bit(8) keep their values through UPDATE and DELETE and INSERT', async () => {
    expect(await stored()).toEqual([5, -1, 5]);
    await db.runs((await db.write('update', 'SELECT * FROM mypdfix_tiny')).text);
    await db.runs((await db.write('update', 'SELECT * FROM mypdfix_bit')).text);
    expect(await stored()).toEqual([5, -1, 5]);
    await db.runs((await db.write('deleteInsert', 'SELECT * FROM mypdfix_tiny')).text);
    await db.runs((await db.write('deleteInsert', 'SELECT * FROM mypdfix_bit')).text);
    expect(await stored()).toEqual([5, -1, 5]);
  });

  test('B4: DELETE and INSERT of a row with a generated column puts the row back', async () => {
    const written = await db.write('deleteInsert', 'SELECT * FROM mypdfix_g');
    await db.runs(written.text);
    expect(await db.values('SELECT id, a, g FROM mypdfix_g')).toEqual([[1, 5, 10]]);
    expect(written.refused).toBeNull();
  });

  test('B4: DELETE and INSERT of a row with a YEAR puts the row back with its year', async () => {
    const written = await db.write('deleteInsert', 'SELECT * FROM mypdfix_y');
    await db.runs(written.text);
    expect(await db.values('SELECT id, y + 0 FROM mypdfix_y')).toEqual([[1, 2024]]);
  });
});

describeOn('mssql')('the review on SQL Server', () => {
  const db = withDatabase('mssql', connFor('mssql'), {
    up: [
      'CREATE TABLE dbo.mypdfix_o (id int PRIMARY KEY, n nvarchar(20))',
      "INSERT INTO dbo.mypdfix_o VALUES (2, N'order-2')",
      'CREATE TABLE dbo.mypdfix_i (id int PRIMARY KEY, n nvarchar(20))',
      "INSERT INTO dbo.mypdfix_i VALUES (2, N'item-2'), (3, N'item-3')",
    ],
    down: ['DROP TABLE IF EXISTS dbo.mypdfix_o', 'DROP TABLE IF EXISTS dbo.mypdfix_i'],
  });

  test('B5: a batch with SELECT INTO and EXEC gives no origin for any of its result sets', async () => {
    const batch = 'SELECT * INTO #mypdfix_x FROM dbo.mypdfix_o WHERE id = 2\n'
      + 'SELECT * FROM dbo.mypdfix_i WHERE id > 2\n'
      + "EXEC('SELECT id, n FROM #mypdfix_x')";
    const answer = await run('mssql', connFor('mssql'), batch);
    expect(answer.errors).toEqual([]);
    expect(answer.sets.map(item => item.rows)).toEqual([[[3, 'item-3']], [[2, 'order-2']]]);
    expect([originOf(answer.plan, 0, 0, 2), originOf(answer.plan, 0, 1, 2)]).toEqual([null, null]);
    expect(db.catalog).not.toBeNull();
  });
});

(hasJava && hasSqlite ? describe : describe.skip)('the review on SQLite', () => {
  const file = path.join(work, 'mypdfix_review.db');
  execFileSync('sqlite3', [file, 'CREATE TABLE mypdfix_g (id INTEGER PRIMARY KEY, a INT,'
    + ' g INT GENERATED ALWAYS AS (a * 2) STORED, v INT GENERATED ALWAYS AS (a + 1) VIRTUAL);'
    + ' INSERT INTO mypdfix_g (id, a) VALUES (1, 5);']);
  const db = withDatabase('sqlite', sqliteConn(file), { up: [], down: [] });
  afterAll(() => fs.unlinkSync(file));

  test('B4: DELETE and INSERT of a row with generated columns puts the row back', async () => {
    const written = await db.write('deleteInsert', 'SELECT * FROM mypdfix_g');
    await db.runs(written.text);
    expect(await db.values('SELECT id, a, g, v FROM mypdfix_g')).toEqual([[1, 5, 10, 6]]);
    expect(written.refused).toBeNull();
  });
});
