import { changesCatalog } from '../src/lib/sqlconsole/catalog/stale';
import { MAX_VIEWS, forgetViews, recall, remember } from '../src/lib/sqlconsole/catalog/memo';
import { toUnits } from '../src/lib/sqlconsole/units';

const ok = { kind: 'count', count: 0 };
const bad = { kind: 'error', code: 'SQL_ERROR', message: 'no' };

// a run of `sql` on `dialect` whose units ended as `results` say, one list of items for each
const runOf = (sql, dialect, ...results) => {
  const plan = {
    dialect,
    units: toUnits({
      text: sql, base: 0, baseLine: 1, scope: 'all', editorText: sql,
    }, dialect),
  };
  return {
    plan,
    units: results.map((items, index) => ({ index, ms: 1, items, cancelled: false })),
  };
};

describe('did a run change what the tree lists', () => {
  test.each([
    'CREATE TABLE t (a int)',
    'alter table t add b int',
    'DROP VIEW v',
    'RENAME TABLE a TO b',
    'COMMENT ON TABLE t IS \'x\'',
    'CREATE OR REPLACE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql',
    '-- first\nCREATE INDEX i ON t (a)',
  ])('yes: %s', (sql) => {
    expect(changesCatalog(runOf(sql, 'postgresql', [ok]))).toBe(true);
  });

  test.each([
    'SELECT 1',
    'INSERT INTO t VALUES (1)',
    'UPDATE t SET a = 1',
    'DELETE FROM t',
    'SELECT comment FROM t',
    'SELECT \'DROP TABLE t\'',
    '/* DROP TABLE t */ SELECT 1',
    'SELECT * FROM t INTO OUTFILE \'x\'',
  ])('no: %s', (sql) => {
    expect(changesCatalog(runOf(sql, 'mysql', [ok]))).toBe(false);
  });

  test('a statement that failed changes nothing, and neither does one that was stopped', () => {
    expect(changesCatalog(runOf('DROP TABLE t', 'mysql', [bad]))).toBe(false);
    expect(changesCatalog(runOf('DROP TABLE dbo.missing', 'mssql', [bad]))).toBe(false);
    expect(changesCatalog(runOf('CREATE TABLE t (a int, b int)', 'mssql', [bad]))).toBe(false);
    const stopped = runOf('DROP TABLE t', 'mysql', [[ok]]);
    stopped.units[0].cancelled = true;
    expect(changesCatalog(stopped)).toBe(false);
  });

  test('a unit of several statements that failed or was stopped part-way may have run the others', () => {
    // SQL Server goes on with a batch after most errors: a was dropped, missing was not
    expect(changesCatalog(runOf('DROP TABLE dbo.a\nDROP TABLE dbo.missing', 'mssql', [ok, bad])))
      .toBe(true);
    expect(changesCatalog(runOf('SELECT 1\nDROP TABLE dbo.a\nSELECT 1/0', 'mssql', [ok, bad])))
      .toBe(true);
    const stopped = runOf("CREATE TABLE dbo.a (id int)\nWAITFOR DELAY '00:01'", 'mssql', [ok]);
    stopped.units[0].cancelled = true;
    expect(changesCatalog(stopped)).toBe(true);
    // nothing in it changes the catalog: no refresh, failed or not
    expect(changesCatalog(runOf('SELECT 1\nSELECT 1/0', 'mssql', [ok, bad]))).toBe(false);
  });

  test('a unit that did not run does not count, and the ones that did, do, in any place', () => {
    const run = runOf('SELECT 1;\nCREATE TABLE t (a int);\nDROP TABLE u', 'mysql', [ok], [ok]);
    expect(changesCatalog(run)).toBe(true);
    const onlyFirst = runOf('SELECT 1;\nDROP TABLE u', 'mysql', [ok]);
    expect(changesCatalog(onlyFirst)).toBe(false);
  });

  test('a unit of several statements, which is a batch on SQL Server: any of them', () => {
    expect(changesCatalog(runOf('SELECT 1; DROP TABLE t', 'mssql', [ok]))).toBe(true);
    expect(changesCatalog(runOf('SELECT 1; SELECT 2', 'mssql', [ok]))).toBe(false);
  });

  describe('on SQL Server', () => {
    test.each([
      "EXEC sp_rename 'a', 'b'",
      "execute sp_rename 'a', 'b'",
      'SELECT a INTO t2 FROM t',
      'INSERT INTO t VALUES (1)\nDROP TABLE u',
      'SET NOCOUNT ON\nSELECT * INTO dbo.copy FROM dbo.t',
      "sp_rename 'a', 'b'",
      "EXEC sys.sp_rename 'a', 'b'",
      'IF 1 = 1\nCREATE TABLE t (a int)',
      'CREATE PROCEDURE p AS SELECT 1\nGO\nSELECT 1',
    ])('yes: %s', (sql) => {
      expect(changesCatalog(runOf(sql, 'mssql', [ok]))).toBe(true);
    });

    test.each([
      'EXEC sp_who',
      'INSERT INTO t SELECT * FROM u',
      'SELECT drop_count FROM t',
    ])('no: %s', (sql) => {
      expect(changesCatalog(runOf(sql, 'mssql', [ok]))).toBe(false);
    });
  });

  test('PostgreSQL makes a table with SELECT INTO too, and an INSERT from a SELECT makes none', () => {
    expect(changesCatalog(runOf('SELECT * INTO new_t FROM t', 'postgresql', [ok]))).toBe(true);
    expect(changesCatalog(runOf('WITH x AS (SELECT 1 AS a) SELECT a INTO new_t FROM x', 'postgresql', [ok])))
      .toBe(true);
    expect(changesCatalog(runOf('INSERT INTO t SELECT * FROM u', 'postgresql', [ok]))).toBe(false);
    expect(changesCatalog(runOf('SELECT a FROM t', 'postgresql', [ok]))).toBe(false);
  });

  test('a run with nothing in it changes nothing', () => {
    expect(changesCatalog({ plan: { dialect: 'mysql', units: [] }, units: [] })).toBe(false);
  });
});

describe('what a tab left open in its tree', () => {
  beforeEach(forgetViews);

  test('is found again for the same draft and target, and a fresh state for any other', () => {
    expect(recall('1', 'cat:a')).toEqual({ expanded: null, query: '', scroll: 0 });
    const state = { expanded: new Set(['db']), query: 'ord', scroll: 44 };
    remember('1', 'cat:a', state);
    expect(recall('1', 'cat:a')).toBe(state);
    expect(recall('2', 'cat:a').query).toBe('');
    expect(recall('1', 'cat:b').query).toBe('');
  });

  test('the most recently used MAX_VIEWS are kept', () => {
    for (let i = 0; i < MAX_VIEWS + 5; i += 1) {
      remember(`${i}`, 'cat:a', { expanded: null, query: `${i}`, scroll: 0 });
    }
    recall('5', 'cat:a');
    expect(recall('0', 'cat:a').query).toBe('');
    expect(recall(`${MAX_VIEWS + 4}`, 'cat:a').query).toBe(`${MAX_VIEWS + 4}`);
    expect(recall('5', 'cat:a').query).toBe('5');
  });
});
