import { toUnits } from '../src/lib/sqlconsole/units';

const sqls = (text, dialect) => toUnits({ text }, dialect).map(u => u.sql);

describe('toUnits on SQL Server', () => {
  test('a unit is a batch: control flow with inner semicolons stays whole', () => {
    const batch = 'DECLARE @n INT = 2;\nIF @n > 1\nBEGIN\n  INSERT INTO a_log (n) VALUES (@n);\n'
      + '  SELECT * FROM a_log;\nEND';
    expect(sqls(batch, 'mssql')).toEqual([batch]);
  });

  test.each([
    ['GO lines end a batch', 'SELECT 1;\nGO\nSELECT 2;\nSELECT 3\ngo\n', ['SELECT 1;', 'SELECT 2;\nSELECT 3']],
    ['GO inside a string stays in it', "SELECT 'a\nGO\nb'\nGO\nSELECT 2", ["SELECT 'a\nGO\nb'", 'SELECT 2']],
    ['GO inside a comment stays in it', 'SELECT 1 /*\nGO\n*/ + 1\nGO\nSELECT 2', ['SELECT 1 /*\nGO\n*/ + 1', 'SELECT 2']],
    ['a line holding only a slash divides', 'SELECT 6\n/\n2', ['SELECT 6\n/\n2']],
    ['a batch of nothing but a comment is not sent', '-- setup\nGO\nSELECT 1', ['SELECT 1']],
  ])('%s', (name, text, expected) => {
    expect(sqls(text, 'mssql')).toEqual(expected);
  });

  test.each([
    ['SELECT * FROM a_big_table', true],
    ["select top 5 name from t where note = 'INSERT; DROP'", true],
    ['SELECT [update], "delete" FROM t -- then delete it', true],
    ['SELECT a FROM t;\nSELECT b FROM u', false],
    ['SELECT a FROM t SELECT b FROM u', false],
    ['SELECT a FROM t UNION ALL SELECT b FROM u EXCEPT SELECT c FROM v', true],
    ['SELECT a FROM t WHERE b IN (SELECT b FROM u) AND c > ALL (SELECT c FROM v)', true],
    ['SELECT 1; CALL touch_all()', false],
    ['SELECT * FROM big\nCOMMIT', false],
    ['SELECT * FROM big ROLLBACK TRAN', false],
    ['SELECT * FROM big\nDBCC CHECKIDENT (t, RESEED, 0)', false],
    ['SELECT * FROM big\nSET IDENTITY_INSERT t ON', false],
    ["SELECT * FROM big\nPRINT 'done'", false],
    ["SELECT * FROM big RAISERROR('x', 16, 1)", false],
    ['SELECT * FROM big\nBEGIN TRAN', false],
    ['SELECT * FROM big\nFETCH NEXT FROM a_cursor', false],
    ['SELECT * FROM big\nTHROW 50000, N\'x\', 1', false],
    ['SELECT * FROM big\nIF @@ROWCOUNT > 0 SELECT 1', false],
    ["SELECT * FROM big\nWAITFOR DELAY '00:00:01'", false],
    ['SELECT a FROM t ORDER BY a OFFSET 10 ROWS FETCH NEXT 5 ROWS ONLY', true],
    ['SELECT CASE WHEN a = 1 THEN 2 ELSE 3 END AS b FROM t OPTION (RECOMPILE);', true],
    ['SELECT a FROM t; ', true],
    ['SELECT * INTO #copy FROM t', false],
    ['SELECT * FROM t; DELETE FROM t', false],
    ['SELECT 1; EXEC dbo.touch_all', false],
    ['SELECT 1 execute dbo.touch_all', false],
    ['UPDATE t SET a = 1', false],
    ['WITH c AS (SELECT 1 AS a) SELECT * FROM c', true],
    [';WITH c AS (SELECT 1 AS a) SELECT * FROM c', true],
    ['WITH c AS (SELECT 1 AS a) DELETE FROM t WHERE a IN (SELECT a FROM c)', false],
    ['DECLARE @i INT = 1; SELECT @i', false],
    ['INSERT INTO t (a) VALUES (1)', false],
    ['MERGE t USING u ON t.id = u.id WHEN MATCHED THEN UPDATE SET a = 1;', false],
    ['SELECT 1; TRUNCATE TABLE t', false],
    ['SELECT 1; CREATE TABLE x (a INT)', false],
    ['SELECT 1; ALTER TABLE x ADD b INT', false],
    ['SELECT 1; DROP TABLE x', false],
  ])('%j is one SELECT and nothing else: %s', (text, oneSelect) => {
    expect(toUnits({ text }, 'mssql').map(u => u.oneSelect)).toEqual([oneSelect]);
  });
});

describe('toUnits on the other databases', () => {
  test.each([
    ['mysql', 'INSERT INTO t VALUES (1);\nUPDATE t SET a = 2;\nSELECT * FROM t',
      ['INSERT INTO t VALUES (1)', 'UPDATE t SET a = 2', 'SELECT * FROM t']],
    ['postgresql', "SELECT 'a;b';\nDO $$ BEGIN PERFORM 1; END $$;",
      ["SELECT 'a;b'", 'DO $$ BEGIN PERFORM 1; END $$']],
    ['oracle', 'SELECT 1 FROM dual;\nBEGIN\n  NULL;\nEND;\n/\nSELECT 2 FROM dual;',
      ['SELECT 1 FROM dual', 'BEGIN\n  NULL;\nEND;', 'SELECT 2 FROM dual']],
    ['sqlite', 'CREATE TABLE t (a);\nINSERT INTO t VALUES (1);', ['CREATE TABLE t (a)', 'INSERT INTO t VALUES (1)']],
    ['generic', 'SELECT 1; SELECT 2', ['SELECT 1', 'SELECT 2']],
  ])('%s: a unit is one statement', (dialect, text, expected) => {
    expect(sqls(text, dialect)).toEqual(expected);
  });

  test('a statement that is one SELECT is told apart from one that writes', () => {
    ['mysql', 'postgresql', 'oracle', 'sqlite', 'generic'].forEach((dialect) => {
      expect(toUnits({ text: 'UPDATE t SET a = 1; SELECT * FROM t' }, dialect).map(u => u.oneSelect))
        .toEqual([false, true]);
    });
  });
});

describe('where a unit stands in the editor', () => {
  const editor = '-- report\nSELECT 1;\n\nSELECT 2\n  FROM t;\nSELECT 3;';

  test('index, span and line of each unit of the whole text', () => {
    expect(toUnits({ text: editor }, 'postgresql')).toEqual([
      { index: 0, sql: 'SELECT 1', span: { start: 10, end: 18 }, line: 2, oneSelect: true },
      { index: 1, sql: 'SELECT 2\n  FROM t', span: { start: 21, end: 38 }, line: 4, oneSelect: true },
      { index: 2, sql: 'SELECT 3', span: { start: 40, end: 48 }, line: 6, oneSelect: true },
    ]);
  });

  test.each(['mssql', 'mysql', 'oracle'])('a selection keeps the offsets and lines of the editor (%s)', (dialect) => {
    const base = editor.indexOf('SELECT 2');
    const units = toUnits({ text: editor.slice(base), base, baseLine: 4 }, dialect);
    expect(units.length).toBeGreaterThan(0);
    units.forEach((u) => {
      expect(editor.slice(u.span.start, u.span.end)).toBe(u.sql);
      expect(u.line).toBe(editor.slice(0, u.span.start).split('\n').length);
    });
    expect(units[0]).toMatchObject({ index: 0, line: 4, span: { start: base } });
  });

  test('text with Windows line ends counts its lines the same way', () => {
    const units = toUnits({ text: 'SELECT 1;\r\n\r\nSELECT 2;' }, 'mysql');
    expect(units.map(u => [u.sql, u.line])).toEqual([['SELECT 1', 1], ['SELECT 2', 3]]);
  });

  test('blanks and comments alone give no unit', () => {
    expect(toUnits({ text: '  \n-- nothing\n/* at all */\n' }, 'mssql')).toEqual([]);
    expect(toUnits({ text: ' ; ;\n' }, 'mysql')).toEqual([]);
    expect(toUnits({ text: '' }, 'oracle')).toEqual([]);
    expect(toUnits({}, 'generic')).toEqual([]);
  });
});
