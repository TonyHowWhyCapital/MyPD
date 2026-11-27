import { dangers } from '../src/lib/sqlconsole/danger';
import { toUnits } from '../src/lib/sqlconsole/units';

const found = (text, dialect) => dangers(toUnits({ text }, dialect), dialect)
  .map(d => [d.reason, d.preview]);

describe('statements a run asks about', () => {
  test.each([
    ['generic', 'DROP TABLE t', [['drop', 'DROP TABLE t']]],
    ['mysql', 'drop view if exists v', [['drop', 'drop view if exists v']]],
    ['oracle', 'ALTER TABLE t DROP COLUMN c', [['drop', 'ALTER TABLE t DROP COLUMN c']]],
    ['mysql', 'ALTER TABLE `t` ADD x INT, DROP y', [['drop', 'ALTER TABLE `t` ADD x INT, DROP y']]],
    ['postgresql', 'TRUNCATE TABLE t', [['truncate', 'TRUNCATE TABLE t']]],
    ['oracle', 'ALTER TABLE t TRUNCATE PARTITION p1', [['truncate', 'ALTER TABLE t TRUNCATE PARTITION p1']]],
    ['mysql', 'DELETE FROM t', [['deleteAll', 'DELETE FROM t']]],
    ['mysql', 'UPDATE t SET a = 1', [['updateAll', 'UPDATE t SET a = 1']]],
    ['mssql', 'DELETE t FROM t JOIN u ON u.id = t.id', [['deleteAll', 'DELETE t FROM t JOIN u ON u.id = t.id']]],
    ['postgresql', 'UPDATE t SET a = (SELECT b FROM u WHERE u.id = 1)',
      [['updateAll', 'UPDATE t SET a = (SELECT b FROM u WHERE u.id = 1)']]],
    ['postgresql', 'WITH gone AS (DELETE FROM a RETURNING *) INSERT INTO b SELECT * FROM gone',
      [['deleteAll', 'WITH gone AS (DELETE FROM a RETURNING *)']]],
    ['oracle', 'BEGIN\n  DELETE FROM t;\nEND;', [['deleteAll', 'DELETE FROM t']]],
    ['mysql', 'DELETE FROM t ORDER BY id LIMIT 5', [['deleteAll', 'DELETE FROM t ORDER BY id LIMIT 5']]],
  ])('%s: %j is listed', (dialect, text, expected) => {
    expect(found(text, dialect)).toEqual(expected);
  });

  test.each([
    ['mysql', 'DELETE FROM t WHERE id = 1'],
    ['mysql', "UPDATE t SET a = 'x' WHERE id IN (SELECT id FROM u)"],
    ['oracle', 'UPDATE t SET a = 1 WHERE CURRENT OF c'],
    ['oracle', 'UPDATE (SELECT a FROM t) SET a = 1 WHERE a = 2'],
    ['postgresql', 'SELECT * FROM t WHERE id = 1 FOR UPDATE'],
    ['postgresql', 'SELECT * FROM t FOR NO KEY UPDATE'],
    ['mysql', 'ALTER TABLE c ADD CONSTRAINT fk FOREIGN KEY (p) REFERENCES p (id) ON DELETE CASCADE ON UPDATE SET NULL'],
    ['mysql', 'ALTER TABLE t ADD at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
    ['mysql', 'INSERT INTO t (id, a) VALUES (1, 2) ON DUPLICATE KEY UPDATE a = 2'],
    ['mysql', 'UPDATE t SET a = IF(b > 0, 1, 2) WHERE id = 3'],
    ['postgresql', 'INSERT INTO t (id, a) VALUES (1, 2) ON CONFLICT (id) DO UPDATE SET a = 2'],
    ['postgresql', 'GRANT SELECT, UPDATE, DELETE ON t TO app'],
    ['postgresql', 'REVOKE DELETE ON t FROM app'],
    ['oracle', 'CREATE TRIGGER trg BEFORE INSERT OR UPDATE OR DELETE ON t FOR EACH ROW\nBEGIN\n  NULL;\nEND;'],
    ['mssql', 'CREATE TRIGGER trg ON t AFTER UPDATE AS\nIF UPDATE(a) UPDATE u SET n = n + 1 WHERE id = 1'],
    ['mssql', 'UPDATE STATISTICS t'],
    ['mssql', "SELECT 'drop table t; delete from t' AS s -- truncate table t\n/* DELETE FROM t */"],
    ['mssql', 'UPDATE t SET a = CASE WHEN b = 1 THEN 2 ELSE 3 END WHERE id = 5'],
    ['mssql', 'UPDATE t WITH (ROWLOCK) SET a = 1 FROM t INNER MERGE JOIN u ON u.id = t.id WHERE u.x = 1'],
    ['mssql', 'MERGE t USING u ON t.id = u.id\nWHEN MATCHED THEN UPDATE SET a = u.a\n'
      + 'WHEN NOT MATCHED THEN INSERT (id) VALUES (u.id);'],
    ['mssql', 'ALTER TABLE t ADD "DROP" INT, [truncate] INT'],
    ['generic', "COMMENT ON COLUMN t.c IS 'DROP me'"],
    ['generic', ''],
  ])('%s: %j is not', (dialect, text) => {
    expect(found(text, dialect)).toEqual([]);
  });

  test('a MERGE that deletes what the source does not hold asks', () => {
    expect(found('MERGE t USING u ON t.id = u.id\nWHEN MATCHED THEN UPDATE SET a = u.a\n'
      + 'WHEN NOT MATCHED BY SOURCE THEN DELETE;', 'mssql').map(([reason]) => reason)).toEqual(['deleteAll']);
  });

  test('a WHERE of the statement after does not count where no semicolon is needed', () => {
    expect(found('UPDATE t SET a = 1 SELECT * FROM t WHERE x = 1', 'mssql'))
      .toEqual([['updateAll', 'UPDATE t SET a = 1']]);
    expect(found('SET NOCOUNT ON\nDELETE FROM t\nSELECT * FROM u WHERE id = 1', 'mssql'))
      .toEqual([['deleteAll', 'DELETE FROM t']]);
    expect(found('DELETE FROM t\nCREATE INDEX i ON u (a) WHERE a IS NOT NULL', 'mssql'))
      .toEqual([['deleteAll', 'DELETE FROM t']]);
  });

  test('every statement of a batch is judged on its own', () => {
    const batch = "IF OBJECT_ID('old_t') IS NOT NULL DROP TABLE old_t\n"
      + 'IF @all = 1 BEGIN DELETE FROM t END ELSE DELETE FROM t WHERE id = @id\n'
      + 'TRUNCATE TABLE log_t; UPDATE t SET seen = 0';
    expect(found(batch, 'mssql')).toEqual([
      ['drop', 'DROP TABLE old_t'],
      ['deleteAll', 'DELETE FROM t'],
      ['truncate', 'TRUNCATE TABLE log_t'],
      ['updateAll', 'UPDATE t SET seen = 0'],
    ]);
  });

  test('in MySQL the UPDATE after DO is the body of a loop, a statement of its own', () => {
    const body = 'CREATE PROCEDURE p() BEGIN WHILE 1 = 1 DO UPDATE t SET a = 1; END WHILE; END';
    expect(found(body, 'mysql')).toEqual([['updateAll', 'UPDATE t SET a = 1']]);
  });
});

describe('where a listed statement stands', () => {
  const editor = '-- cleanup\nSELECT 1\nGO\nSELECT 2\n\nDELETE FROM t -- all of it\n  ;\nDROP TABLE t';

  test('unit, editor span and editor line of each', () => {
    const list = dangers(toUnits({ text: editor }, 'mssql'), 'mssql');
    expect(list.map(d => [d.unit, d.reason, d.line, editor.slice(d.span.start, d.span.end)])).toEqual([
      [1, 'deleteAll', 6, 'DELETE FROM t'],
      [1, 'drop', 8, 'DROP TABLE t'],
    ]);
  });

  test('a selection keeps the offsets and lines of the editor', () => {
    const base = editor.indexOf('DELETE');
    const units = toUnits({ text: editor.slice(base), base, baseLine: 6 }, 'mysql');
    expect(dangers(units, 'mysql').map(d => [d.unit, d.line, editor.slice(d.span.start, d.span.end)]))
      .toEqual([[0, 6, 'DELETE FROM t'], [1, 8, 'DROP TABLE t']]);
  });

  test('the preview is one line without comments, cut at 160 characters', () => {
    const [short] = dangers(toUnits({ text: 'DELETE -- every row\n  FROM   t\n  /* now */' }, 'mysql'), 'mysql');
    expect(short.preview).toBe('DELETE FROM t');
    const [long] = dangers(toUnits({ text: `UPDATE t SET ${'a = 1, '.repeat(60)}b = 2` }, 'mysql'), 'mysql');
    expect(long.preview).toHaveLength(160);
    expect(long.preview.startsWith('UPDATE t SET a = 1, a = 1,')).toBe(true);
    expect(long.preview.endsWith('…')).toBe(true);
  });

  test('one statement that is dangerous twice is listed once for each reason', () => {
    expect(found('ALTER TABLE t DROP COLUMN a, DROP COLUMN b', 'mysql')).toHaveLength(1);
    expect(found('BEGIN DROP TABLE a; DELETE FROM b; END;', 'oracle').map(d => d[0]))
      .toEqual(['drop', 'deleteAll']);
  });
});
