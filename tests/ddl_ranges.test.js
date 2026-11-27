import { splitStatements, splitRanges, batchRanges } from '../src/lib/ddl_statements';

const slices = (text, ranges) => ranges.map(r => text.slice(r.start, r.end));

const trigger = `CREATE OR REPLACE TRIGGER trg_t
BEFORE INSERT ON t FOR EACH ROW
DECLARE
  v NUMBER;
BEGIN
  IF :NEW.id IS NULL THEN
    SELECT seq.NEXTVAL INTO v FROM dual;
    :NEW.id := v;
  END IF;
END;`;
const oracleProc = `CREATE OR REPLACE PROCEDURE p(a IN NUMBER) IS
  x NUMBER := CAST(a AS NUMBER);
BEGIN
  x := x + 1;
END p;`;
const packageSpec = `CREATE OR REPLACE PACKAGE pk AS
  PROCEDURE a;
  FUNCTION b RETURN NUMBER;
END pk;`;
const packageBody = `CREATE OR REPLACE PACKAGE BODY pk AS
  PROCEDURE a IS
  BEGIN
    NULL;
  END a;
  FUNCTION b RETURN NUMBER IS
  BEGIN
    RETURN 1;
  END b;
END pk;`;
const pgFunction = `CREATE OR REPLACE FUNCTION touch() RETURNS trigger AS $body$
BEGIN
  NEW.updated := now();
  RETURN NEW;
END;
$body$ LANGUAGE plpgsql`;
const mysqlProc = `CREATE PROCEDURE p()
BEGIN
  DECLARE v INT;
  SET v = CASE WHEN 1 = 1 THEN 1 ELSE 0 END;
  CASE v
    WHEN 1 THEN SELECT 'one';
    ELSE SELECT 'other';
  END CASE;
  WHILE v < 3 DO
    SET v = v + 1;
  END WHILE;
END`;
const block = `BEGIN
  EXECUTE IMMEDIATE 'ALTER TABLE t ADD c NUMBER';
  EXECUTE IMMEDIATE 'ALTER TABLE t ADD d NUMBER';
END;`;

// the scripts tests/ddl_statements.test.js splits, each with its dialect
const SCRIPTS = [
  ['ALTER TABLE a ADD COLUMN x INT;\nALTER TABLE b ADD COLUMN y VARCHAR(10);\n\nALTER TABLE c DROP COLUMN z;', 'mysql'],
  ["UPDATE t SET a = 'x;y''s; z'; SELECT 1", 'postgresql'],
  ['-- first; still a comment\nALTER TABLE a ADD x INT; /* note; with ; semicolons */\n'
    + 'ALTER TABLE b /* inside; */ ADD y INT -- tail;\n;', 'generic'],
  ['ALTER TABLE `a;b` ADD `c;d` INT; SELECT 1', 'mysql'],
  ['ALTER TABLE [a;b] ADD [c;d] INT; SELECT 1', 'mssql'],
  ['ALTER TABLE "a;b" ADD "c;d" INT; SELECT 1', 'oracle'],
  [`${pgFunction};\nCREATE FUNCTION one() RETURNS int AS $$ SELECT 1; $$ LANGUAGE sql;\n`
    + 'ALTER TABLE t ADD c INT;', 'postgresql'],
  [`ALTER TABLE t ADD (c NUMBER);\n${trigger}\n/\nALTER TABLE t ADD (d NUMBER);\n`, 'oracle'],
  [`${oracleProc}\n/\n`, 'oracle'],
  [`${oracleProc}\nSELECT 1 FROM dual;`, 'oracle'],
  [`${packageSpec}\n/\n${packageBody}\n/\n`, 'oracle'],
  ['ALTER TABLE t ADD c INT\nGO\nCREATE PROCEDURE dbo.p AS\nSET NOCOUNT ON;\nSELECT 1;\n  go  \n'
    + 'ALTER TABLE t ADD d INT\nGo', 'mssql'],
  ['SELECT a / b FROM go_table\nWHERE go = 1', 'mssql'],
  [`${mysqlProc};\nALTER TABLE t ADD c INT;`, 'mysql'],
  [`${block}\n/`, 'oracle'],
  [`${block}\nSELECT 1;`, 'postgresql'],
  ['BEGIN TRANSACTION; ALTER TABLE t ADD c INT; COMMIT;', 'mssql'],
  ['ALTER TABLE t MODIFY (c VARCHAR2(20));\n/\n', 'oracle'],
  ['  ;\n;\n-- nothing here;\n/* nor here */;\n\n', 'mysql'],
  ['', 'generic'],
  ["INSERT INTO t VALUES ('a\\';b'); SELECT 1", 'mysql'],
];

describe('splitRanges', () => {
  test.each(SCRIPTS)('the ranges cut %j into the statements of splitStatements', (text, dialect) => {
    const ranges = splitRanges(text, dialect);
    expect(slices(text, ranges)).toEqual(splitStatements(text, dialect));
    ranges.forEach((r, i) => {
      expect(r.start).toBeGreaterThanOrEqual(i === 0 ? 0 : ranges[i - 1].end);
      expect(r.end).toBeGreaterThan(r.start);
    });
  });

  test('a range counts from the start of the text, blanks and comments included', () => {
    expect(splitRanges('  SELECT 1;\n-- next\nSELECT 2 ;', 'mysql'))
      .toEqual([{ start: 2, end: 10 }, { start: 20, end: 28 }]);
  });

  test('an Oracle block ends after its semicolon, a plain statement before it', () => {
    const text = 'BEGIN NULL; END;\nSELECT 1 FROM dual;';
    expect(slices(text, splitRanges(text, 'oracle'))).toEqual(['BEGIN NULL; END;', 'SELECT 1 FROM dual']);
  });

  test('a statement never starts or ends with a blank, even when a string is left open', () => {
    expect(splitRanges("SELECT 'abc \n", 'generic')).toEqual([{ start: 0, end: 11 }]);
    expect(splitRanges('SELECT\u3000', 'generic')).toEqual([{ start: 0, end: 6 }]);
    expect(splitStatements("SELECT 'abc \n", 'generic')).toEqual(["SELECT 'abc"]);
  });

  test('nothing to split gives no range', () => {
    expect(splitRanges(undefined, 'generic')).toEqual([]);
    expect(splitRanges(' \n-- only a comment\n', 'mssql')).toEqual([]);
  });
});

describe('batchRanges', () => {
  const batches = text => slices(text, batchRanges(text));

  test('control flow with inner semicolons is one batch', () => {
    const batch = "IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'a')\nBEGIN\n  DROP TABLE a;\n"
      + '  CREATE TABLE a (id INT);\nEND';
    expect(batches(batch)).toEqual([batch]);
    const loop = 'DECLARE @i INT = 0;\nWHILE @i < 3 BEGIN PRINT @i; SET @i += 1; END;';
    expect(batches(loop)).toEqual([loop]);
  });

  test('GO lines separate batches, in any case and with blanks around', () => {
    expect(batches('SELECT 1;\nGO\nSELECT 2\n  go  \nSELECT 3;\nGo\n'))
      .toEqual(['SELECT 1;', 'SELECT 2', 'SELECT 3;']);
  });

  test('a range counts from the start of the text and leaves the comments around a batch out', () => {
    expect(batchRanges('-- first\nSELECT 1\nGO\n/* second */\nSELECT 2 -- tail\n'))
      .toEqual([{ start: 9, end: 17 }, { start: 34, end: 42 }]);
  });

  test('GO inside a string, a bracketed name or a comment does not separate', () => {
    const text = "SELECT 'a\nGO\nb' AS s, [x\nGO\ny] FROM t\n/*\nGO\n*/\nSELECT 2";
    expect(batches(text)).toEqual([text]);
  });

  test('a line holding only a slash is a division, not a separator', () => {
    const text = 'SELECT 6\n/\n2';
    expect(batches(text)).toEqual([text]);
  });

  test('GO with a repeat count is not a separator in this version', () => {
    const text = 'SELECT 1\nGO 5\nSELECT 2';
    expect(batches(text)).toEqual([text]);
  });

  test('batches of nothing but blanks and comments are left out', () => {
    expect(batches('-- nothing\nGO\n\nGO\n/* nor here */\nGO\nSELECT 1')).toEqual(['SELECT 1']);
    expect(batchRanges('')).toEqual([]);
    expect(batchRanges(undefined)).toEqual([]);
  });
});
