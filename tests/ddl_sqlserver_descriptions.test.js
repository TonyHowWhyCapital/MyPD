import { parseSqlServerDdl } from '../src/lib/ddl/sqlserver';
import { emptyDescriptionBatch, resolveVariableDescriptions } from '../src/lib/ddl/sqlserver_descriptions';

const sql = lines => lines.join('\n');
const remarks = (result, name) => {
  const table = result.tables.find(t => t.defKey === name);
  return { table: table.remark, ...table.fields.reduce((a, f) => ({ ...a, [f.defKey]: f.remark }), {}) };
};

const TABLES = sql([
  'CREATE TABLE dbo.Fruit (FruitId int NOT NULL, Colour varchar(10) NULL, CreatedBy varchar(20) NOT NULL);',
  'CREATE TABLE dbo.Basket (BasketId int NOT NULL, Size tinyint NULL);',
  'GO',
]);

// rows of (table, column or NULL, text) walked by a cursor into sp_addextendedproperty
const cursorScript = (declare, insert, cursor, fetch, extra = []) => sql([
  TABLES,
  declare,
  insert,
  "  ('Fruit', NULL, N'水果;各種水果'),",
  "  ('Fruit', 'Colour', N'顏色'),",
  "  ('Basket', NULL, N'籃子'),",
  "  ('Basket', 'Size', N'尺寸 (S/M/L)'),",
  "  ('Ghost', NULL, N'沒有這張表'),",
  "  ('Fruit', 'Nope', N'沒有這個欄位');",
  ...extra,
  'DECLARE @tn sysname, @cn sysname, @txt nvarchar(200);',
  cursor,
  'OPEN c;',
  fetch,
  'WHILE @@FETCH_STATUS = 0',
  'BEGIN',
  '    IF @cn IS NULL',
  "        EXEC sys.sp_addextendedproperty @name = N'MS_Description', @value = @txt,",
  "             @level0type = N'SCHEMA', @level0name = N'dbo',",
  "             @level1type = N'TABLE',  @level1name = @tn;",
  '    ELSE',
  "        EXEC sys.sp_addextendedproperty @name = N'MS_Description', @value = @txt,",
  "             @level0type = N'SCHEMA', @level0name = N'dbo',",
  "             @level1type = N'TABLE',  @level1name = @tn,",
  "             @level2type = N'COLUMN', @level2name = @cn;",
  `    ${fetch}`,
  'END',
  'CLOSE c;',
  'DEALLOCATE c;',
  'GO',
]);

const EXPECTED = {
  Fruit: { table: '水果;各種水果', FruitId: null, Colour: '顏色', CreatedBy: null },
  Basket: { table: '籃子', BasketId: null, Size: '尺寸 (S/M/L)' },
};

test('rows of a table variable fed through a cursor become table and column remarks', () => {
  const result = parseSqlServerDdl(cursorScript(
    'DECLARE @rows TABLE (Tbl sysname, Col sysname NULL, Txt nvarchar(200));',
    'INSERT INTO @rows (Tbl, Col, Txt) VALUES',
    'DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT Tbl, Col, Txt FROM @rows;',
    'FETCH NEXT FROM c INTO @tn, @cn, @txt;',
  ));
  expect(remarks(result, 'Fruit')).toEqual(EXPECTED.Fruit);
  expect(remarks(result, 'Basket')).toEqual(EXPECTED.Basket);
  expect(result.warnings).toEqual([]);
  expect(result.skipped).toEqual([]);
});

test('the column order follows the names, not the positions', () => {
  // the variable table stores the text first; the cursor selects it last
  const result = parseSqlServerDdl(cursorScript(
    'DECLARE @rows TABLE (Txt nvarchar(200), Tbl sysname, Col sysname NULL);',
    'INSERT @rows (Tbl, Col, Txt) VALUES',
    'DECLARE c CURSOR FOR SELECT r.Tbl, r.Col AS ColumnName, Txt FROM @rows r ORDER BY Tbl;',
    'FETCH NEXT FROM c INTO @tn, @cn, @txt;',
  ));
  expect(remarks(result, 'Fruit')).toEqual(EXPECTED.Fruit);
  expect(remarks(result, 'Basket')).toEqual(EXPECTED.Basket);
});

test('without a cursor to follow, three-value rows read as table, column or NULL, text', () => {
  const result = parseSqlServerDdl(cursorScript(
    'DECLARE @rows TABLE (Tbl sysname, Col sysname NULL, Txt nvarchar(200));',
    'INSERT INTO @rows VALUES',
    'DECLARE c CURSOR FOR SELECT * FROM @rows;',
    'FETCH NEXT FROM c INTO @tn, @cn, @txt;',
  ));
  expect(remarks(result, 'Fruit')).toEqual(EXPECTED.Fruit);
  expect(remarks(result, 'Basket')).toEqual(EXPECTED.Basket);
});

test('rows added by INSERT ... SELECT cannot be read and are warned about with their line', () => {
  const script = cursorScript(
    'DECLARE @rows TABLE (Tbl sysname, Col sysname NULL, Txt nvarchar(200));',
    'INSERT INTO @rows (Tbl, Col, Txt) VALUES',
    'DECLARE c CURSOR FOR SELECT Tbl, Col, Txt FROM @rows;',
    'FETCH NEXT FROM c INTO @tn, @cn, @txt;',
    [
      '-- shared audit columns',
      'INSERT INTO @rows (Tbl, Col, Txt)',
      'SELECT t.Tbl, a.Col, a.Txt FROM (SELECT DISTINCT Tbl FROM @rows) AS t',
      "CROSS JOIN (VALUES ('CreatedBy', N'建立者')) AS a (Col, Txt);",
    ],
  );
  const line = script.split('\n').findIndex(l => l === 'INSERT INTO @rows (Tbl, Col, Txt)') + 1;
  const result = parseSqlServerDdl(script);
  expect(result.warnings).toEqual([{ kind: 'descriptionsSelect', line }]);
  expect(remarks(result, 'Fruit')).toEqual(EXPECTED.Fruit);
  expect(result.skipped).toEqual([]);
});

test('a table variable that never reaches sp_addextendedproperty gives no remarks', () => {
  const result = parseSqlServerDdl(sql([
    TABLES,
    'DECLARE @rows TABLE (Tbl sysname, Col sysname NULL, Txt nvarchar(200));',
    "INSERT INTO @rows VALUES ('Fruit', NULL, N'水果');",
    'INSERT INTO @rows SELECT * FROM @rows;',
  ]));
  expect(remarks(result, 'Fruit').table).toBeNull();
  expect(result.warnings).toEqual([]);
});

test('the resolver keeps only rows of literal strings', () => {
  const batch = {
    ...emptyDescriptionBatch(),
    inserts: [{ target: '@d', columns: null, rows: [['T', null, 'ok'], ['T', undefined, 'expr'], ['T', 'c']], line: 1 }],
    calls: [{ args: { value: { variable: '@v' }, level1name: { variable: '@t' } }, line: 2 }],
  };
  expect(resolveVariableDescriptions(batch).remarks).toEqual([{ table: 'T', column: null, text: 'ok' }]);
});
