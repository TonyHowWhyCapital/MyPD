import { plainColumns, statementOfResult, tableOfQuery } from '../src/lib/sqlconsole/result_table';

const of = (sql, at, count, dialect = 'mssql') => statementOfResult(sql, dialect, at, count);
const table = (sql, dialect = 'mssql') => tableOfQuery(sql, dialect);
const parts = (sql, dialect) => (table(sql, dialect) || {}).parts;

describe('statementOfResult', () => {
  const batch = 'SELECT * FROM GEN205_CurrencyInfo\n\nSELECT * FROM PKC210_FundLockBankRoute';

  test('gives each result set of a SQL Server batch without a semicolon its own statement', () => {
    expect(of(batch, 0, 2)).toBe('SELECT * FROM GEN205_CurrencyInfo');
    expect(of(batch, 1, 2)).toBe('SELECT * FROM PKC210_FundLockBankRoute');
  });

  test('gives the whole text for one statement, a trailing semicolon left out', () => {
    expect(of('select a from t where x = 1;', 0, 1)).toBe('select a from t where x = 1');
  });

  test('cuts at a semicolon', () => {
    expect(of('SELECT 1 FROM a; SELECT 2 FROM b;', 1, 2)).toBe('SELECT 2 FROM b');
  });

  test('is null when the count of result sets does not match the segments', () => {
    expect(of(batch, 0, 1)).toBeNull();
    expect(of(batch, 0, 3)).toBeNull();
    expect(of('SELECT 1 FROM a', 1, 1)).toBeNull();
  });

  test('is null when any segment is not a SELECT', () => {
    expect(of('INSERT INTO t SELECT * FROM u', 0, 1)).toBeNull();
    expect(of('WITH c AS (SELECT 1) SELECT * FROM c', 0, 1)).toBeNull();
    expect(of('EXEC p', 0, 1)).toBeNull();
    expect(of('IF 1 = 1 SELECT * FROM t', 0, 1)).toBeNull();
    expect(of('SELECT @x = 1\nSELECT * FROM t', 0, 1)).toBeNull();
    expect(of('UPDATE t SET a = 1; SELECT * FROM t', 0, 1)).toBeNull();
  });

  test('keeps UNION ALL, EXCEPT and a bracketed SELECT in one segment', () => {
    expect(of('SELECT 1 FROM a UNION ALL SELECT 2 FROM b', 0, 1))
      .toBe('SELECT 1 FROM a UNION ALL SELECT 2 FROM b');
    expect(of('SELECT 1 FROM a EXCEPT SELECT 2 FROM b', 0, 1)).not.toBeNull();
    expect(of('SELECT * FROM t WHERE x IN (SELECT y FROM u)', 0, 1)).not.toBeNull();
  });

  test('does not read a SELECT inside a string, a comment or a quoted name', () => {
    expect(of('SELECT \'a SELECT b\' FROM t -- SELECT c\n', 0, 1)).not.toBeNull();
    expect(of('SELECT "SELECT" FROM t', 0, 1, 'postgresql')).not.toBeNull();
  });

  test('is null for text that does not close', () => {
    expect(of('SELECT \'x FROM t', 0, 1)).toBeNull();
  });
});

describe('tableOfQuery', () => {
  test('reads a bare name, with a schema, with a database', () => {
    expect(table('SELECT * FROM orders')).toMatchObject({ parts: ['orders'], text: 'orders' });
    expect(parts('SELECT * FROM dbo.orders')).toEqual(['dbo', 'orders']);
    expect(parts('SELECT * FROM shop.dbo.orders')).toEqual(['shop', 'dbo', 'orders']);
  });

  test('keeps the empty middle of db..t', () => {
    expect(table('SELECT * FROM shop..orders')).toMatchObject({ parts: ['shop', '', 'orders'], text: 'shop..orders' });
  });

  test('reads each quoting style and keeps the text as written', () => {
    expect(table('SELECT * FROM [dbo].[Order Item]')).toMatchObject({
      parts: ['dbo', 'Order Item'], text: '[dbo].[Order Item]',
    });
    expect(table('SELECT * FROM "a"."b"', 'postgresql')).toMatchObject({ parts: ['a', 'b'], text: '"a"."b"' });
    expect(table('SELECT * FROM `a`.`b`', 'mysql')).toMatchObject({ parts: ['a', 'b'], text: '`a`.`b`' });
  });

  test('reads a quoted name holding a dot, a space or a doubled quote', () => {
    expect(parts('SELECT * FROM [a.b]')).toEqual(['a.b']);
    expect(parts('SELECT * FROM "my table"', 'postgresql')).toEqual(['my table']);
    expect(parts('SELECT * FROM "a""b"', 'postgresql')).toEqual(['a"b']);
    // the lexer ends a bracketed name at the first `]`, so a doubled one is not read as a name
    expect(table('SELECT * FROM [x]]y]')).toBeNull();
  });

  test('lets an alias with or without AS, and a quoted alias, pass', () => {
    expect(parts('SELECT * FROM t AS a')).toEqual(['t']);
    expect(parts('SELECT * FROM t a WHERE a.x = 1')).toEqual(['t']);
    expect(parts('SELECT * FROM t [a b]')).toEqual(['t']);
    expect(table('SELECT * FROM s.t x').text).toBe('s.t');
  });

  test('lets WHERE, GROUP BY, HAVING, ORDER BY, LIMIT, OFFSET, FETCH, FOR and a semicolon follow', () => {
    [
      'SELECT * FROM t WHERE a = 1', 'SELECT a FROM t GROUP BY a HAVING count(*) > 1',
      'SELECT * FROM t ORDER BY a', 'SELECT * FROM t LIMIT 5', 'SELECT * FROM t OFFSET 5 ROWS',
      'SELECT * FROM t FETCH FIRST 5 ROWS ONLY', 'SELECT * FROM t FOR UPDATE',
      'SELECT * FROM t OPTION (MAXDOP 1)', 'SELECT * FROM t;', 'SELECT TOP 10 * FROM t',
      'select distinct a from t',
    ].forEach(sql => expect(parts(sql, 'mssql')).toEqual(['t']));
  });

  test('lets SQL Server table hints pass, with and without WITH', () => {
    expect(parts('SELECT * FROM t WITH (NOLOCK)')).toEqual(['t']);
    expect(parts('SELECT * FROM t AS a WITH (NOLOCK, READPAST) WHERE a.x = 1')).toEqual(['t']);
    expect(parts('SELECT * FROM t (NOLOCK)')).toEqual(['t']);
    expect(parts('SELECT * FROM t WITH (NOLOCK)', 'postgresql')).toBeUndefined();
  });

  test('is null for a join word, a comma, a subquery, a function call and a set operation', () => {
    [
      'SELECT * FROM a JOIN b ON a.x = b.x', 'SELECT * FROM a INNER JOIN b ON 1 = 1',
      'SELECT * FROM a LEFT JOIN b ON 1 = 1', 'SELECT * FROM a CROSS JOIN b',
      'SELECT * FROM a CROSS APPLY f(a.x)', 'SELECT * FROM a NATURAL JOIN b',
      'SELECT * FROM a, b', 'SELECT * FROM (SELECT 1 AS x) s', 'SELECT * FROM f(1)',
      'SELECT * FROM generate_series(1, 3)', 'SELECT * FROM a UNION SELECT * FROM b',
      'SELECT * FROM a UNION ALL SELECT * FROM b', 'SELECT * FROM a EXCEPT SELECT * FROM b',
      'SELECT * FROM a INTERSECT SELECT * FROM b', 'SELECT * INTO c FROM a',
      'SELECT * FROM ONLY a', 'SELECT * FROM a t (x, y)',
    ].forEach(sql => expect(table(sql, 'postgresql')).toBeNull());
    expect(table('SELECT * FROM f(x)')).toBeNull();
    expect(table('SELECT * FROM f(@j)')).toBeNull();
  });

  test('is null for a name of four parts or a name with a hole at the start', () => {
    expect(table('SELECT * FROM a.b.c.d')).toBeNull();
    expect(table('SELECT * FROM .a')).toBeNull();
  });

  test('does not read FROM in a string, a comment or a quoted name', () => {
    expect(table('SELECT \'from x\' AS a')).toBeNull();
    expect(table('SELECT 1 -- from x\n')).toBeNull();
    expect(table('SELECT "from" FROM t', 'postgresql').parts).toEqual(['t']);
    expect(table('SELECT * /* from x */ FROM t').parts).toEqual(['t']);
  });

  test('takes the first FROM at the top level, not one inside brackets', () => {
    expect(parts('SELECT EXTRACT(year FROM d) FROM t', 'postgresql')).toEqual(['t']);
    expect(parts('SELECT (SELECT 1 FROM u) AS n FROM t')).toEqual(['t']);
  });

  test('is null without FROM and for a statement that is not a SELECT', () => {
    expect(table('SELECT 1')).toBeNull();
    expect(table('DELETE FROM t')).toBeNull();
    expect(table('WITH c AS (SELECT 1) SELECT * FROM c')).toBeNull();
    expect(table('SELECT * FROM t; SELECT * FROM u')).toBeNull();
    expect(table('')).toBeNull();
  });
});

describe('A1 (B5): a batch is told apart only when every segment is a pure SELECT', () => {
  const review = 'SELECT * INTO #x FROM dbo.o WHERE id = 2\nSELECT * FROM dbo.i WHERE id > 2\n'
    + 'EXEC(\'SELECT id, n FROM #x\')';

  test('gives no statement for any result set of the review\'s batch', () => {
    expect([of(review, 0, 2), of(review, 1, 2)]).toEqual([null, null]);
  });

  test('is null for INTO at the top level on every dialect', () => {
    expect(of('SELECT * FROM a\nSELECT * INTO #c FROM b\nSELECT * FROM c', 0, 2)).toBeNull();
    expect(of('SELECT a INTO x FROM t', 0, 1, 'postgresql')).toBeNull();
    expect(of('SELECT a FROM t INTO OUTFILE \'/tmp/x\'', 0, 1, 'mysql')).toBeNull();
  });

  test('is null for an assignment in a select list, and not for a variable after FROM', () => {
    expect(of('SELECT @n = count(*) FROM a\nSELECT * FROM b', 0, 1)).toBeNull();
    expect(of('SELECT @@n = 1, a FROM t', 0, 1)).toBeNull();
    expect(of('SELECT * FROM t WHERE id = @id', 0, 1)).not.toBeNull();
    expect(of('SELECT @v = a FROM t', 0, 1, 'postgresql')).toBeNull();
  });

  test('is null on SQL Server for any word that starts another statement', () => {
    ['EXEC p', 'EXECUTE p', 'INSERT INTO u VALUES (1)', 'DELETE FROM u', 'UPDATE u SET a = 1',
      'MERGE u USING t ON 1 = 1', 'DECLARE @a int', 'SET @a = 1', 'IF 1 = 1 PRINT 1', 'ELSE PRINT 1',
      'WHILE 1 = 0 BREAK', 'BEGIN TRAN', 'PRINT 1', 'USE other', 'CREATE TABLE u (a int)',
      'ALTER TABLE u ADD b int', 'DROP TABLE u', 'TRUNCATE TABLE u', 'RETURN', 'GOTO x',
      'WAITFOR DELAY \'00:00:01\'', 'THROW 50000, \'x\', 1', 'RAISERROR (\'x\', 16, 1)',
      'GRANT SELECT ON u TO p', 'REVOKE SELECT ON u FROM p', 'DENY SELECT ON u TO p', 'COMMIT',
      'ROLLBACK', 'OPEN c', 'CLOSE c', 'DEALLOCATE c', 'BACKUP LOG d TO DISK = \'x\'',
      'RESTORE LOG d', 'DBCC CHECKDB', 'KILL 55', 'CHECKPOINT', 'OUTPUT inserted.a',
      'WITH c AS (SELECT 1 AS a) SELECT * FROM c',
    ].forEach((tail) => {
      expect([tail, of(`SELECT * FROM t WHERE a = 1\n${tail}`, 0, 1)]).toEqual([tail, null]);
    });
  });

  test('lets CASE, FOR UPDATE, a table hint, OFFSET FETCH and TOP WITH TIES stand in a SELECT', () => {
    [
      'SELECT CASE WHEN a = 1 THEN 2 ELSE 3 END AS b FROM t',
      'SELECT * FROM t FOR UPDATE', 'SELECT * FROM t WITH (NOLOCK)',
      'SELECT * FROM t ORDER BY a OFFSET 1 ROWS FETCH NEXT 5 ROWS ONLY',
      'SELECT TOP 5 WITH TIES * FROM t ORDER BY a',
    ].forEach(sql => expect([sql, of(sql, 0, 1)]).toEqual([sql, sql]));
  });

  test('reads the words of another statement only on SQL Server', () => {
    expect(of('SELECT IF(a > 1, 1, 0) AS b FROM t', 0, 1, 'mysql')).not.toBeNull();
    expect(of('SELECT IF(a > 1, 1, 0) AS b FROM t', 0, 1)).toBeNull();
  });
});

describe('A2 (m2): FOR ends the name of the table only before a locking clause', () => {
  test('lets FOR UPDATE, SHARE, NO KEY, KEY, READ and BROWSE follow', () => {
    ['FOR UPDATE', 'FOR SHARE', 'FOR NO KEY UPDATE', 'FOR KEY SHARE', 'FOR READ ONLY', 'FOR BROWSE']
      .forEach(tail => expect(parts(`SELECT * FROM t ${tail}`, 'postgresql')).toEqual(['t']));
  });

  test('is null for FOR JSON and FOR XML', () => {
    expect(table('SELECT * FROM t FOR JSON AUTO')).toBeNull();
    expect(table('SELECT * FROM t FOR XML PATH')).toBeNull();
  });
});

describe('A3 (B2): what each part and each item of the select list is', () => {
  const items = (sql, dialect) => table(sql, dialect).items;

  test('says which parts of the name were quoted', () => {
    expect(table('SELECT * FROM [dbo].orders').quoted).toEqual([true, false]);
    expect(table('SELECT * FROM "Orders"', 'postgresql').quoted).toEqual([true]);
    expect(table('SELECT * FROM shop..t').quoted).toEqual([false, false, false]);
  });

  test('reads a star, a qualified star and bare columns', () => {
    expect(items('SELECT * FROM t')).toEqual([{ star: true }]);
    expect(items('SELECT t.*, a FROM t')).toEqual([{ star: true }, { column: 'a' }]);
    expect(items('SELECT [Name], x.b, s.x.c, "d" FROM t', 'mssql')).toEqual([
      { column: 'Name' }, { column: 'b' }, { column: 'c' }, { column: 'd' }]);
  });

  test('keeps an alias that is the same name, and nothing that renames or computes', () => {
    expect(items('SELECT a AS A, b c, d AS e, a + 1 AS a, upper(b) AS b, x = a, 1, NULL, \'s\','
      + ' CURRENT_TIMESTAMP FROM t')).toEqual([{ column: 'a' }, null, null, null, null, null, null,
      null, null, null]);
    expect(items('SELECT id + 1000 AS id, a FROM t', 'postgresql')).toEqual([null, { column: 'a' }]);
    expect(items('SELECT a::text, (a) FROM t', 'postgresql')).toEqual([null, null]);
  });

  test('skips DISTINCT, ALL and TOP before the items', () => {
    expect(items('SELECT DISTINCT TOP (5) PERCENT WITH TIES a FROM t ORDER BY a')).toEqual([{ column: 'a' }]);
    expect(items('SELECT ALL TOP 10 * FROM t')).toEqual([{ star: true }]);
    expect(items('SELECT DISTINCT a, b FROM t', 'mysql')).toEqual([{ column: 'a' }, { column: 'b' }]);
  });
});

describe('A3: plainColumns', () => {
  const cols = (...names) => names.map(name => ({ name }));
  const star = { star: true };
  const c = column => ({ column });

  test('with no star, the items stand for the columns one each', () => {
    expect(plainColumns([c('id'), null, c('B')], cols('id', 'a', 'b'))).toEqual([true, false, true]);
    expect(plainColumns([c('a')], cols('b'))).toEqual([false]);
  });

  test('with no star, a count that does not fit makes every column not plain', () => {
    expect(plainColumns([c('a'), c('b')], cols('a', 'b', 'c'))).toEqual([false, false, false]);
  });

  test('with one star, the items before and after it stand for the first and last columns', () => {
    expect(plainColumns([c('id'), star, null], cols('id', 'a', 'b', 'x'))).toEqual([true, true, true, false]);
    expect(plainColumns([star], cols('a', 'b'))).toEqual([true, true]);
    expect(plainColumns([c('a'), c('b'), star], cols('a'))).toEqual([false]);
  });

  test('with two stars every column is not plain', () => {
    expect(plainColumns([star, star], cols('a', 'b'))).toEqual([false, false]);
  });
});
