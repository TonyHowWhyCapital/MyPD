import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { configure } from '../src/lib/testdata/db';
import { toUnits } from '../src/lib/sqlconsole/units';
import { resultSets, unitStatus } from '../src/lib/sqlconsole/model';
import { startRun } from '../src/lib/sqlconsole/run';

// The query tab against a real SQL Server, through startRun. Runs only when the throwaway
// container of tests/testdata_db_docker.test.js is up and MYPD_TD_PW holds its password:
//   docker run -d --name mypd-td-mssql --platform linux/amd64 -e ACCEPT_EULA=Y \
//     -e MSSQL_SA_PASSWORD=$MYPD_TD_PW -p 127.0.0.1:21433:1433 \
//     mcr.microsoft.com/mssql/server:2022-latest
// Only 127.0.0.1 is ever contacted. The tests marked "driver" pin what mssql-jdbc 6.2.2 does
// where the design of mypd.SqlRun and of oneSelect (src/lib/sqlconsole/units.js) leans on it.
const PW = process.env.MYPD_TD_PW || '';
const root = path.resolve(__dirname, '..');
const jar = path.join(root, 'public/jar/pdmaner-java.jar');
const names = () => {
  try {
    return `${spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout || ''}`.split('\n');
  } catch (e) {
    return [];
  }
};
const there = !!PW && fs.existsSync(jar) && names().includes('mypd-td-mssql');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mypd-sqlrun-live-'));
afterAll(() => fs.rmdirSync(work, { recursive: true }));
jest.setTimeout(300000);

const connTo = database => ({
  defKey: 'mssql',
  properties: {
    driver_class_name: 'com.microsoft.sqlserver.jdbc.SQLServerDriver',
    url: `jdbc:sqlserver://127.0.0.1:21433;DatabaseName=${database}`,
    username: 'sa',
    password: PW,
  },
});
const planOf = (text, more = {}) => ({
  units: toUnits({ text }, 'mssql'),
  dialect: 'mssql',
  conn: {
    key: 'mssql', name: 'SQL Server', host: '127.0.0.1:21433', database: 'tdtest',
  },
  database: '',
  maxRows: 1000,
  scope: 'all',
  ...more,
});
const run = (plan, more = {}) => {
  const handle = startRun(plan, {
    dataSource: {},
    config: {},
    conn: connTo('tdtest'),
    ...more,
    onUnit: unit => more.onUnit && more.onUnit(unit, handle),
  });
  return handle.promise;
};
const sql = async (text, more) => {
  const outcome = await run(planOf(text), more);
  if (outcome.stop.reason !== 'completed') {
    throw new Error(JSON.stringify(outcome.stop.error || outcome.units[outcome.units.length - 1].items));
  }
  return outcome;
};
const kinds = unit => unit.items.map(item => item.kind);
const FIFTY = 'SELECT TOP (50) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) FROM sys.all_objects';

(there ? describe : describe.skip)('startRun against SQL Server', () => {
  // jest runs the hooks of a skipped block too
  beforeAll(async () => {
    if (there) {
      configure({ jarPath: jar, tmpDir: work });
      await sql("IF DB_ID('tdtest') IS NULL CREATE DATABASE tdtest", { conn: connTo('master') });
    }
  });

  beforeEach(() => sql('DROP TABLE IF EXISTS sq_rows;\nCREATE TABLE sq_rows (id INT PRIMARY KEY, v INT NOT NULL);\n'
    + `INSERT INTO sq_rows (id, v) SELECT n, 0 FROM (${FIFTY}) AS t(n);`));

  afterAll(() => there && sql('DROP FUNCTION IF EXISTS sq_fifty; DROP TABLE IF EXISTS sq_rows;'));

  afterEach(() => {
    expect(fs.readdirSync(work)).toEqual([]);
  });

  test('a batch with control flow, variables, two result sets and PRINT is one unit, told in order', async () => {
    const plan = planOf("SET NOCOUNT ON;\nDECLARE @n INT = 3;\nIF @n > 1\nBEGIN\n  PRINT 'more than one';\n"
      + "  SELECT @n AS n, N'臺北' AS city;\nEND\n"
      + "SELECT name FROM (VALUES ('a'), ('b')) AS v(name) ORDER BY name;\nPRINT 'done';");
    expect(plan.units).toHaveLength(1);
    const outcome = await run(plan);
    expect(outcome.stop).toEqual({ reason: 'completed' });
    const [unit] = outcome.units;
    expect(kinds(unit)).toEqual(['message', 'rows', 'rows', 'message']);
    expect(unit.items[0].text).toBe('more than one');
    expect(unit.items[1]).toMatchObject({ no: 1, rows: [[3, '臺北']], cut: null });
    expect(unit.items[1].columns.map(c => c.name)).toEqual(['n', 'city']);
    expect(unit.items[2]).toMatchObject({ no: 2, rows: [['a'], ['b']], cut: null });
    expect(unit.items[3].text).toBe('done');
  });

  test('GO separates units that run one after the other and share the connection', async () => {
    const outcome = await sql('CREATE TABLE #scratch (n INT);\nINSERT INTO #scratch VALUES (1), (2);\nGO\n'
      + 'UPDATE #scratch SET n = n * 10;\nGO\nSELECT n FROM #scratch ORDER BY n;');
    // the driver tells a CREATE as a count of 0
    expect(outcome.units[0].items).toEqual([{ kind: 'count', count: 0 }, { kind: 'count', count: 2 }]);
    expect(outcome.units[1].items).toEqual([{ kind: 'count', count: 2 }]);
    expect(outcome.units[2].items[0].rows).toEqual([[10], [20]]);
  });

  test('an error in the middle of a batch is told between what came before and after it; no unit follows', async () => {
    const editor = "SELECT 1 AS first_one;\nRAISERROR('custom failure', 16, 1);\nSELECT 2 AS second_one;\n"
      + "RAISERROR('only a notice', 10, 1);\nGO\nSELECT 3 AS never;";
    const outcome = await run(planOf(editor));
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
    expect(outcome.units).toHaveLength(1);
    const [unit] = outcome.units;
    expect(unitStatus(unit)).toBe('failed');
    expect(kinds(unit)).toEqual(['rows', 'error', 'rows', 'message']);
    expect(unit.items[1]).toMatchObject({ message: 'custom failure', dbCode: 50000 });
    expect(unit.items[2].rows).toEqual([[2]]);
    expect(unit.items[3].text).toBe('only a notice');
  });

  test('the place of an error is the name the server quotes, when the batch holds it once', async () => {
    const editor = '-- look\nSELECT 1 AS one;\nSELECT *\n  FROM sq_no_such_table;';
    const outcome = await run(planOf(editor));
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
    const error = outcome.units[0].items.find(item => item.kind === 'error');
    expect(error).toMatchObject({ code: 'TABLE_MISSING', dbCode: 208, line: 4 });
    expect(editor.slice(error.at.start, error.at.end)).toBe('sq_no_such_table');
  });

  test('driver: after execute() itself failed, the rest of the batch is still told', async () => {
    const outcome = await run(planOf('INSERT INTO sq_rows (id, v) VALUES (1, 0);\nSELECT COUNT(*) AS n FROM sq_rows;'));
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
    const [unit] = outcome.units;
    // the server adds "The statement has been terminated." as a message
    const told = unit.items.filter(item => item.kind !== 'message');
    expect(told.map(item => item.kind)).toEqual(['error', 'rows']);
    expect(told[0]).toMatchObject({ code: 'CONSTRAINT', dbCode: 2627 });
    expect(told[1].rows).toEqual([[50]]);
  });

  test('after a SELECT cancelled at the limit, the units that follow run on the same connection untouched', async () => {
    const plan = planOf('SELECT id FROM sq_rows ORDER BY id;\nGO\nUPDATE sq_rows SET v = v + 1;\nGO\n'
      + 'SELECT COUNT(*) AS n FROM sq_rows WHERE v = 1;', { maxRows: 10 });
    expect(plan.units.map(u => u.oneSelect)).toEqual([true, false, true]);
    const outcome = await run(plan);
    expect(outcome.stop).toEqual({ reason: 'completed' });
    expect(outcome.units[0].items[0]).toMatchObject({ cut: 'rows' });
    expect(outcome.units[0].items[0].rows).toHaveLength(10);
    expect(outcome.units[1].items).toEqual([{ kind: 'count', count: 50 }]);
    expect(outcome.units[2].items[0].rows).toEqual([[50]]);
  });

  test('server: SET ROWCOUNT, which the driver would limit rows with, also limits an UPDATE and a function a query calls', async () => {
    await sql('CREATE OR ALTER FUNCTION sq_fifty() RETURNS @t TABLE (n INT) AS\nBEGIN\n'
      + '  INSERT INTO @t SELECT id FROM sq_rows;\n  RETURN;\nEND');
    const limited = await sql('SET ROWCOUNT 11;\nUPDATE sq_rows SET v = v + 1;\n'
      + 'SELECT COUNT(*) AS n FROM sq_fifty();\nSET ROWCOUNT 0;');
    expect(limited.units[0].items).toMatchObject([{ kind: 'count', count: 11 }, { kind: 'rows', rows: [[11]] }]);
  });

  test('a batch that writes is read to the limit and goes on after it', async () => {
    const outcome = await run(planOf('SELECT id FROM sq_rows ORDER BY id;\nUPDATE sq_rows SET v = v + 1;\n'
      + 'SELECT COUNT(*) AS n FROM sq_rows WHERE v = 1;', { maxRows: 10 }));
    expect(outcome.stop).toEqual({ reason: 'completed' });
    const [unit] = outcome.units;
    expect(kinds(unit)).toEqual(['rows', 'count', 'rows']);
    expect(unit.items[0].rows.map(r => r[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(unit.items[0].cut).toBe('rows');
    expect(unit.items[1].count).toBe(50);
    expect(unit.items[2].rows).toEqual([[50]]);
  });

  test('a plain SELECT over millions of rows answers within seconds at limit 1000', async () => {
    const outcome = await run(planOf('SELECT a.object_id AS x, b.object_id AS y\n'
      + 'FROM sys.all_objects a CROSS JOIN sys.all_objects b'));
    expect(outcome.stop).toEqual({ reason: 'completed' });
    const [{ item }] = resultSets(outcome.units);
    expect(item.rows).toHaveLength(1000);
    expect(item.cut).toBe('rows');
    expect(outcome.units[0].ms).toBeLessThan(5000);
  });

  test('Stop of WAITFOR DELAY ends the request on the server and keeps the unit before it', async () => {
    let stoppedAt = 0;
    const outcome = await run(planOf("SELECT 1 AS one;\nGO\nWAITFOR DELAY '00:01:00';\nGO\nSELECT 2 AS never;"), {
      onUnit: (unit, handle) => {
        if (unit.index === 0) {
          setTimeout(() => {
            stoppedAt = Date.now();
            handle.cancel();
          }, 1000);
        }
      },
    });
    expect(Date.now() - stoppedAt).toBeLessThan(2500);
    expect(outcome.stop).toEqual({ reason: 'cancelled' });
    expect(outcome.units.map(u => [u.index, unitStatus(u)])).toEqual([[0, 'done'], [1, 'cancelled']]);
    const waiting = await sql("SELECT COUNT(*) AS n FROM sys.dm_exec_requests WHERE wait_type = N'WAITFOR';");
    expect(waiting.units[0].items[0].rows).toEqual([[0]]);
  });

  test('a loop that prints for ever does not fill the summary: 1000 items, the rest counted', async () => {
    const outcome = await sql('DECLARE @i INT = 0;\nWHILE @i < 1200\nBEGIN\n  PRINT @i;\n  SET @i += 1;\nEND');
    const { items } = outcome.units[0];
    expect(items).toHaveLength(1001);
    expect(items[999]).toMatchObject({ kind: 'message', text: '999' });
    expect(items[1000]).toEqual({
      kind: 'elided', counts: 0, messages: 200, results: 0,
    });
  });

  test('values of SQL Server arrive as the grid shows them', async () => {
    const outcome = await sql("SELECT REPLICATE(CAST(N'x' AS NVARCHAR(MAX)), 40000) AS big,\n"
      + "  CAST(REPLICATE(CAST('a' AS VARCHAR(MAX)), 5000) AS VARBINARY(MAX)) AS bytes,\n"
      + "  CAST('2024-03-10 02:30:00' AS DATETIME) AS at_time, CAST(1 AS BIT) AS flag,\n"
      + '  CAST(9007199254740993 AS BIGINT) AS wide, CAST(1.50 AS DECIMAL(5, 2)) AS amount,\n'
      + '  CAST(NULL AS INT) AS none, CAST(0x00FF10 AS VARBINARY(8)) AS few,\n'
      + "  CAST('2024-05-01 10:00:00.1234567' AS DATETIME2(7)) AS fine,\n"
      + "  CAST('2024-05-01 10:00:00.1234567 +08:00' AS DATETIMEOFFSET) AS zoned,\n"
      + "  CAST('10:00:00.25' AS TIME(2)) AS clock, CAST('09:30:00' AS TIME(0)) AS whole,\n"
      + "  CAST('2024-05-01' AS DATE) AS day, CAST('2024-05-01 10:00:00.123' AS DATETIME) AS old");
    expect(outcome.units[0].items[0].rows).toEqual([[
      { clipped: 'x'.repeat(32768), length: 40000, binary: false },
      { clipped: '61'.repeat(4096), length: 5000, binary: true },
      '2024-03-10 02:30:00',
      true,
      '9007199254740993',
      1.5,
      null,
      { clipped: '00ff10', length: 3, binary: true },
      '2024-05-01 10:00:00.1234567',
      '2024-05-01 10:00:00.1234567 +08:00',
      '10:00:00.25',
      '09:30:00',
      '2024-05-01',
      '2024-05-01 10:00:00.123',
    ]]);
  });

  test('the database chosen for the run is the one the units run in', async () => {
    const outcome = await run(planOf('SELECT DB_NAME() AS db', { database: 'tdtest' }), { conn: connTo('master') });
    expect(outcome.units[0].items[0].rows).toEqual([['tdtest']]);
    const plain = await run(planOf('SELECT DB_NAME() AS db'), { conn: connTo('master') });
    expect(plain.units[0].items[0].rows).toEqual([['master']]);
  });

  test('the row limit does not reach into a function a query calls', async () => {
    await sql('CREATE OR ALTER FUNCTION sq_fifty() RETURNS @t TABLE (n INT) AS\nBEGIN\n'
      + '  INSERT INTO @t SELECT id FROM sq_rows;\n  RETURN;\nEND');
    const plan = planOf('SELECT COUNT(*) AS n FROM sq_fifty();', { maxRows: 10 });
    expect(plan.units[0].oneSelect).toBe(true);
    const outcome = await run(plan);
    expect(outcome.units[0].items[0].rows).toEqual([[50]]);
  });

  test('a SELECT followed by COMMIT in one batch is read past the limit, and the COMMIT runs', async () => {
    const outcome = await run(planOf('BEGIN TRAN;\nUPDATE sq_rows SET v = 5;\nGO\n'
      + 'SELECT id FROM sq_rows ORDER BY id\nCOMMIT\nGO\nSELECT @@TRANCOUNT AS open_tran;', { maxRows: 10 }));
    expect(outcome.stop).toEqual({ reason: 'completed' });
    expect(outcome.units[1].items[0].cut).toBe('rows');
    expect(outcome.units[2].items[0].rows).toEqual([[0]]);
    const after = await sql('SELECT COUNT(*) AS n FROM sq_rows WHERE v = 5;');
    expect(after.units[0].items[0].rows).toEqual([[50]]);
  });

  test('a wrong password is refused, and the password is in nothing that comes back', async () => {
    const conn = connTo('tdtest');
    const wrong = { ...conn, properties: { ...conn.properties, password: `${PW}-not` } };
    const outcome = await run(planOf('SELECT 1'), { conn: wrong });
    expect(outcome.stop).toMatchObject({ reason: 'refused', error: { code: 'LOGIN_FAILED' } });
    expect(outcome.units).toEqual([]);
    expect(JSON.stringify(outcome)).not.toContain(PW);
  });
});
