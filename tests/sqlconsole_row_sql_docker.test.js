import { startRun } from '../src/lib/sqlconsole/run';
import { toUnits } from '../src/lib/sqlconsole/units';
import { acquire, resetCatalogs } from '../src/lib/sqlconsole/catalog/store';
import { originOf, writeRows } from '../src/app/container/sqlconsole/rowSql';
import {
  cleanUp, connOf, live, shellOf, targetOf, PROJECT,
} from './sqlconsole_catalog_live';

// The rows of a result written as SQL and run on the database they came from: what a row is
// after its own DELETE and INSERT, its own UPDATE and its own SELECT must be the row it was. The
// statements are written through the whole path of the tab (the statement's table, the catalog
// read by the real tool for the key, the driver's own word for a generated column). Runs only
// when MYPD_TD_PW holds the password of the throwaway containers and one is up. Everything it
// makes is named mypdrow_ and is dropped at the end.
const describeLive = live.length > 0 ? describe : describe.skip;
jest.setTimeout(600000);
afterAll(() => {
  resetCatalogs();
  cleanUp();
});

const TABLES = {
  mssql: {
    table: 'dbo.mypdrow_t',
    loose: 'dbo.mypdrow_nokey',
    // what the database writes itself: read back it is never what it was
    ignore: ['rv'],
    // a rowversion and a computed column: the driver calls them read-only
    fixed: ['rv', 'c_calc'],
    up: [
      'DROP TABLE IF EXISTS dbo.mypdrow_t',
      'DROP TABLE IF EXISTS dbo.mypdrow_nokey',
      'CREATE TABLE dbo.mypdrow_t (id int IDENTITY(1,1) PRIMARY KEY, c_big bigint, c_dec decimal(18,4),'
        + ' c_mon money, c_flt float, c_bit bit, c_ch char(3), c_vc varchar(50), c_nvc nvarchar(100),'
        + ' c_d date, c_tm time(7), c_dt datetime, c_dt2 datetime2(7), c_sdt smalldatetime,'
        + ' c_dto datetimeoffset(7), c_uid uniqueidentifier, c_vb varbinary(20), c_xml xml, rv rowversion,'
        + ' c_calc AS (c_dec * 2))',
      'INSERT INTO dbo.mypdrow_t (c_big, c_dec, c_mon, c_flt, c_bit, c_ch, c_vc, c_nvc, c_d, c_tm, c_dt,'
        + ' c_dt2, c_sdt, c_dto, c_uid, c_vb, c_xml) VALUES (9007199254740993, 1234.5678, 99.95, 0.1, 1,'
        + " 'ab', 'it''s', N'王小明' + NCHAR(10) + N'第二行' + NCHAR(9) + N'tab', '20240229',"
        + " '13:14:15.1234567', '2024-05-01T10:11:12.123', '2024-05-01T10:11:12.1234567',"
        + " '2024-05-01T10:11:00', '2024-05-01 10:11:12.1234567 +08:00',"
        + " 'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11', 0xDEADBEEF, '<a>1</a>')",
      'INSERT INTO dbo.mypdrow_t (c_big) VALUES (NULL)',
      'INSERT INTO dbo.mypdrow_t (c_big, c_dec, c_mon, c_flt, c_bit, c_ch, c_vc, c_nvc, c_d, c_tm, c_dt,'
        + " c_dt2, c_sdt, c_dto, c_uid, c_vb, c_xml) VALUES (-1, -0.0001, 0, -15000000000, 0, '', '', N'',"
        + " '19000101', '00:00:00', '1900-01-01T00:00:00', '0001-01-01T00:00:00', '1900-01-01T00:00:00',"
        + " '0001-01-01 00:00:00 +00:00', '00000000-0000-0000-0000-000000000000', 0x, '')",
      'CREATE TABLE dbo.mypdrow_nokey (a int, b nvarchar(20), t text)',
      "INSERT INTO dbo.mypdrow_nokey VALUES (1, N'p', 'x'), (1, N'p', 'x'), (2, NULL, 'y')",
    ],
    down: ['DROP TABLE IF EXISTS dbo.mypdrow_t', 'DROP TABLE IF EXISTS dbo.mypdrow_nokey'],
  },
  mysql: {
    table: 'mypdrow_t',
    loose: 'mypdrow_nokey',
    ignore: [],
    fixed: [],
    up: [
      'DROP TABLE IF EXISTS mypdrow_t',
      'DROP TABLE IF EXISTS mypdrow_nokey',
      'CREATE TABLE mypdrow_t (id int AUTO_INCREMENT PRIMARY KEY, c_big bigint, c_dec decimal(18,4),'
        + ' c_dbl double, c_bit bit(1), c_tiny tinyint(1), c_vc varchar(100), c_txt text, c_d date,'
        + ' c_tm time(6), c_dt datetime(6), c_ts timestamp(6) NULL, c_json json, c_blob blob,'
        + " c_enum enum('a','b')) CHARACTER SET utf8mb4",
      'INSERT INTO mypdrow_t (c_big, c_dec, c_dbl, c_bit, c_tiny, c_vc, c_txt, c_d, c_tm, c_dt, c_ts,'
        + " c_json, c_blob, c_enum) VALUES (9007199254740993, 1234.5678, 0.1, b'1', 1,"
        + " CONCAT('it''s ', CHAR(92), ' back'), CONCAT('王小明', CHAR(10), '第二行'), '2024-02-29',"
        + " '13:14:15.123456', '2024-05-01 10:11:12.123456', '2024-05-01 10:11:12.123456',"
        + " '{\"a\": 1}', X'DEADBEEF', 'b')",
      'INSERT INTO mypdrow_t (c_big) VALUES (NULL)',
      'INSERT INTO mypdrow_t (c_big, c_dec, c_dbl, c_bit, c_tiny, c_vc, c_txt, c_d, c_tm, c_dt, c_ts,'
        + " c_json, c_blob, c_enum) VALUES (-1, -0.0001, -15000000000, b'0', 0, '', '', '1000-01-01',"
        + " '00:00:00', '1000-01-01 00:00:00', '1970-01-02 00:00:00', '[]', X'', 'a')",
      'CREATE TABLE mypdrow_nokey (a int, b varchar(20), t text)',
      "INSERT INTO mypdrow_nokey VALUES (1, 'p', 'x'), (1, 'p', 'x'), (2, NULL, 'y')",
    ],
    down: ['DROP TABLE IF EXISTS mypdrow_t', 'DROP TABLE IF EXISTS mypdrow_nokey'],
  },
  postgresql: {
    table: 'mypdrow_t',
    loose: 'mypdrow_nokey',
    ignore: [],
    fixed: [],
    up: [
      'DROP TABLE IF EXISTS mypdrow_t',
      'DROP TABLE IF EXISTS mypdrow_nokey',
      'CREATE TABLE mypdrow_t (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, c_big bigint,'
        + ' c_num numeric(18,4),'
        + ' c_dbl double precision, c_bool boolean, c_vc varchar(100), c_txt text, c_d date, c_tm time,'
        + ' c_ts timestamp, c_tstz timestamptz, c_uuid uuid, c_bytea bytea, c_jsonb jsonb, c_arr int[],'
        + ' c_bit bit(1))',
      'INSERT INTO mypdrow_t (c_big, c_num, c_dbl, c_bool, c_vc, c_txt, c_d, c_tm, c_ts, c_tstz, c_uuid,'
        + ' c_bytea, c_jsonb, c_arr, c_bit) VALUES (9007199254740993, 1234.5678, 0.1, true,'
        + " 'it''s ' || chr(92) || ' back', '王小明' || chr(10) || '第二行', '2024-02-29',"
        + " '13:14:15.123456', '2024-05-01 10:11:12.123456', '2024-05-01 10:11:12.123456+08',"
        + " 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', decode('DEADBEEF', 'hex'), '{\"a\": 1}', '{1,2,3}',"
        + " B'1')",
      'INSERT INTO mypdrow_t (c_big) VALUES (NULL)',
      'INSERT INTO mypdrow_t (c_big, c_num, c_dbl, c_bool, c_vc, c_txt, c_d, c_tm, c_ts, c_tstz, c_uuid,'
        + " c_bytea, c_jsonb, c_arr, c_bit) VALUES (-1, -0.0001, -15000000000, false, '', '',"
        + " '0001-01-01', '00:00:00', '0001-01-01 00:00:00', '1970-01-01 00:00:00+00',"
        + " '00000000-0000-0000-0000-000000000000', decode('', 'hex'), '[]', '{}', B'0')",
      'CREATE TABLE mypdrow_nokey (a int, b varchar(20), t text)',
      "INSERT INTO mypdrow_nokey VALUES (1, 'p', 'x'), (1, 'p', 'x'), (2, NULL, 'y')",
    ],
    down: ['DROP TABLE IF EXISTS mypdrow_t', 'DROP TABLE IF EXISTS mypdrow_nokey'],
  },
};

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

// a text run as the tab runs it: its plan, its errors as text, and its result sets in order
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

Object.keys(TABLES).forEach((dialect) => {
  const describeOne = live.includes(dialect) ? describeLive : describe.skip;
  describeOne(`rows written as SQL and run on ${dialect}`, () => {
    const fixture = TABLES[dialect];
    const conn = live.includes(dialect) ? connOf(dialect) : null;
    let release = () => {};
    let catalog = null;

    // the rows of a table as the tab shows them, without what the database writes itself
    const read = async (table, order = 'id') => {
      const answer = await run(dialect, conn, `SELECT * FROM ${table} ORDER BY ${order}`);
      expect(answer.errors).toEqual([]);
      const [item] = answer.sets;
      const kept = item.columns.map((c, at) => at).filter(
        at => !fixture.ignore.includes(item.columns[at].name));
      return {
        plan: answer.plan,
        item,
        seen: item.rows.map(row => kept.map(at => row[at])),
      };
    };
    const write = async (form, { plan, item }, rows) => {
      const written = await writeRows(form, {
        origin: originOf(plan, 0, 0, 1), dialect, columns: item.columns, rows,
      }, catalog);
      expect(written.failure).toBeNull();
      return written;
    };

    beforeAll(async () => {
      expect(await each(dialect, conn, fixture.up)).toEqual([]);
      const target = targetOf(conn);
      release = acquire(target, PROJECT);
      catalog = { key: target.key, shell: shellOf(conn) };
    });
    afterAll(async () => {
      release();
      await each(dialect, conn, fixture.down);
    });

    test('the driver names the generated key, and what cannot be written', async () => {
      const { item } = await read(fixture.table);
      expect(item.columns.filter(c => c.auto).map(c => c.name)).toEqual(['id']);
      expect(item.columns.filter(c => c.readOnly && !c.auto).map(c => c.name))
        .toEqual(fixture.fixed);
    });

    test('DELETE and INSERT of every row leaves every row what it was', async () => {
      const before = await read(fixture.table);
      const written = await write('deleteInsert', before, before.item.rows);
      expect(written.notes).toMatchObject({
        unknown: false, loose: false, cut: 0, skipped: [],
      });
      expect((await run(dialect, conn, written.text)).errors).toEqual([]);
      expect((await read(fixture.table)).seen).toEqual(before.seen);
    });

    test('UPDATE of every row with its own values leaves every row what it was', async () => {
      const before = await read(fixture.table);
      const written = await write('update', before, before.item.rows);
      expect((await run(dialect, conn, written.text)).errors).toEqual([]);
      expect((await read(fixture.table)).seen).toEqual(before.seen);
    });

    test('INSERT without the generated key adds a row that differs only in its key', async () => {
      const before = await read(fixture.table);
      const written = await write('insertNoAuto', before, [before.item.rows[0]]);
      expect(written.text).not.toMatch(/IDENTITY_INSERT/);
      expect((await run(dialect, conn, written.text)).errors).toEqual([]);
      const after = await read(fixture.table);
      expect(after.seen).toHaveLength(before.seen.length + 1);
      const added = after.seen[after.seen.length - 1];
      expect(added.slice(1)).toEqual(before.seen[0].slice(1));
      expect(added[0]).not.toEqual(before.seen[0][0]);
      const gone = await write('delete', after, [after.item.rows[after.item.rows.length - 1]]);
      expect((await run(dialect, conn, gone.text)).errors).toEqual([]);
      expect((await read(fixture.table)).seen).toEqual(before.seen);
    });

    test('SELECT and WHERE of two rows find those two rows', async () => {
      const before = await read(fixture.table);
      const two = [before.item.rows[0], before.item.rows[2]];
      const select = await write('select', before, two);
      const found = await run(dialect, conn, select.text);
      expect(found.errors).toEqual([]);
      expect(found.sets[0].rows.map(row => row[0]).sort()).toEqual(two.map(row => row[0]).sort());
      const where = await write('where', before, [before.item.rows[1]]);
      const one = await run(dialect, conn, `SELECT * FROM ${fixture.table} ${where.text}`);
      expect(one.errors).toEqual([]);
      expect(one.sets[0].rows.map(row => row[0])).toEqual([before.item.rows[1][0]]);
    });

    test('a table with no key: the DELETE of a row reaches that row and says it is loose', async () => {
      const before = await read(fixture.loose, 'a, b');
      const written = await write('delete', before, [before.item.rows[2]]);
      expect(written.notes.loose).toBe(true);
      expect((await run(dialect, conn, written.text)).errors).toEqual([]);
      expect((await read(fixture.loose, 'a, b')).seen).toEqual(before.seen.slice(0, 2));
    });
  });
});

const describeMssql = live.includes('mssql') ? describe : describe.skip;
describeMssql('a SQL Server batch of several SELECTs', () => {
  const conn = live.includes('mssql') ? connOf('mssql') : null;

  test('two SELECTs with no semicolon give two result sets, each of its own table', async () => {
    await each('mssql', conn, ['DROP TABLE IF EXISTS dbo.mypdrow_a', 'DROP TABLE IF EXISTS dbo.mypdrow_b',
      'CREATE TABLE dbo.mypdrow_a (x int)', 'CREATE TABLE dbo.mypdrow_b (y int)',
      'INSERT INTO dbo.mypdrow_a VALUES (1)', 'INSERT INTO dbo.mypdrow_b VALUES (2)']);
    const answer = await run('mssql', conn, 'SELECT * FROM dbo.mypdrow_a\n\nSELECT * FROM dbo.mypdrow_b WITH (NOLOCK)');
    await each('mssql', conn, ['DROP TABLE IF EXISTS dbo.mypdrow_a', 'DROP TABLE IF EXISTS dbo.mypdrow_b']);
    expect(answer.errors).toEqual([]);
    expect(answer.plan.units).toHaveLength(1);
    expect(answer.sets.map(item => item.columns[0].name)).toEqual(['x', 'y']);
    expect(originOf(answer.plan, 0, 0, 2).text).toBe('dbo.mypdrow_a');
    expect(originOf(answer.plan, 0, 1, 2).text).toBe('dbo.mypdrow_b');
  });
});
