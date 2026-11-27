// The SQL Server scripts as text, for runs without a server (sqlserver_live.test.js runs them).
const { splitStatements } = require('../src/lib/ddl_statements');
const {
  field, index, order, project, createScript, alterScript, edit,
} = require('./fixtures/sqlserver_order');

const statements = script => splitStatements(script, 'mssql');
const migrate = (change, before = order()) => statements(
  alterScript(project([before]), project([edit(before, change)])));
const at = (list, pattern) => list.findIndex(s => pattern.test(s));

describe('CREATE TABLE', () => {
  const create = entity => statements(createScript(project([entity])));
  const table = entity => create(entity).find(s => s.startsWith('CREATE TABLE'));

  test('a precision of 0 is written for time types, an empty length is not', () => {
    const entity = edit(order(), (e) => {
      e.fields.push(field('AT_OFFSET', 'datetimeoffset', { len: '0' }));
      e.fields.push(field('PLAIN', 'time'));
      e.fields.push(field('COUNT_0', 'int', { len: 0 }));
    });
    expect(table(entity)).toMatch(/OPEN_AT time\(0\),/);
    expect(table(entity)).toMatch(/SEEN_AT datetime2\(3\),/);
    expect(table(entity)).toMatch(/AT_OFFSET datetimeoffset\(0\),/);
    expect(table(entity)).toMatch(/PLAIN time,/);
    expect(table(entity)).toMatch(/COUNT_0 int,/);
  });

  test('descriptions are N literals with quotes doubled', () => {
    const entity = edit(order(), (e) => { e.fields[1].comment = "the customer's name"; });
    expect(create(entity)).toContain("EXEC sp_addextendedproperty N'MS_Description', N'名稱;the customer''s name', "
      + "N'SCHEMA', N'dbo', N'TABLE', N'T_ORDER', N'COLUMN', N'NAME'");
    expect(create(entity)).toContain("EXEC sp_addextendedproperty N'MS_Description', N'訂單;每筆委託一列', "
      + "N'SCHEMA', N'dbo', N'TABLE', N'T_ORDER', NULL, NULL");
  });

  test('an identity column keeps the comma after it', () => {
    const entity = edit(order(), (e) => { e.fields[0].autoIncrement = true; });
    expect(table(entity)).toMatch(/ID INT IDENTITY\(1,1\) NOT NULL,\n/);
  });
});

describe('the incremental script', () => {
  test('a changed default is dropped by its constraint and added again', () => {
    const list = migrate((e) => { e.fields[4].defaultValue = '1'; });
    expect(list).toEqual([
      expect.stringMatching(/^BEGIN\s+DECLARE @df1 nvarchar\(260\) = \(SELECT QUOTENAME\(name\) FROM sys\.default_constraints .*N'QTY'.*\)\s+IF @df1 IS NOT NULL EXEC\(N'ALTER TABLE \[dbo\]\.\[T_ORDER\] DROP CONSTRAINT ' \+ @df1\)\s+END$/s),
      'ALTER TABLE [dbo].[T_ORDER] ADD DEFAULT 1 FOR [QTY]',
    ]);
  });

  test('a type change writes the type and the nullability, never a DEFAULT', () => {
    const list = migrate((e) => { e.fields[4].type = 'bigint'; e.fields[2].len = 3; });
    expect(list).toContain('ALTER TABLE [dbo].[T_ORDER] ALTER COLUMN [QTY] bigint NOT NULL');
    expect(list).toContain('ALTER TABLE [dbo].[T_ORDER] ALTER COLUMN [OPEN_AT] time(3) NULL');
    expect(list).toContain('ALTER TABLE [dbo].[T_ORDER] ADD DEFAULT 0 FOR [QTY]');
    expect(list.filter(s => /ALTER COLUMN.*DEFAULT/.test(s))).toEqual([]);
    expect(at(list, /DROP CONSTRAINT/)).toBeLessThan(at(list, /ALTER COLUMN \[QTY\]/));
  });

  test('a description change alone updates the description and alters nothing', () => {
    const list = migrate((e) => { e.fields[1].defName = "客戶's 名稱"; });
    expect(list).toEqual([
      "IF EXISTS (SELECT 1 FROM sys.fn_listextendedproperty(N'MS_Description', N'SCHEMA', N'dbo', N'TABLE', N'T_ORDER', N'COLUMN', N'NAME'))\n"
      + "    EXEC sp_updateextendedproperty N'MS_Description', N'客戶''s 名稱;客戶的名稱', N'SCHEMA', N'dbo', N'TABLE', N'T_ORDER', N'COLUMN', N'NAME'\n"
      + 'ELSE\n'
      + "    EXEC sp_addextendedproperty N'MS_Description', N'客戶''s 名稱;客戶的名稱', N'SCHEMA', N'dbo', N'TABLE', N'T_ORDER', N'COLUMN', N'NAME'",
    ]);
  });

  test('descriptions follow the remark separator of the project', () => {
    const before = project([order()]);
    const after = project([edit(order(), (e) => { e.defName = '委託單'; })]);
    after.profile.sql = { ...after.profile.sql, remarkSeparator: '|' };
    expect(alterScript(before, after)).toMatch(/N'委託單\|每筆委託一列'/);
  });

  test('a renamed column is renamed first and then changed under its new name', () => {
    const list = migrate((e) => { e.fields[5].defKey = 'MEMO'; e.fields[5].len = 200; });
    expect(list[0]).toBe("EXEC sp_rename N'[dbo].[T_ORDER].[NOTE]', N'MEMO', N'COLUMN'");
    expect(list).toContain('ALTER TABLE [dbo].[T_ORDER] ALTER COLUMN [MEMO] nvarchar(200) NULL');
    expect(list).toContain("ALTER TABLE [dbo].[T_ORDER] ADD DEFAULT 'none' FOR [MEMO]");
  });

  test('a renamed table is renamed with quotes doubled', () => {
    const list = migrate((e) => { e.defKey = "T_O'RDER"; });
    expect(list[0]).toBe("EXEC sp_rename N'[dbo].[T_ORDER]', N'T_O''RDER'");
  });

  test('indexes are dropped before the columns change and built after they are added', () => {
    const list = migrate((e) => {
      e.fields = e.fields.filter(f => f.defKey !== 'NAME');
      e.fields.push(field('FLAG', 'char', { len: 1, defaultValue: "'N'", notNull: true }));
      e.indexes = [index('IX_ORDER_FLAG', ['FLAG'])];
    });
    const dropName = at(list, /DROP INDEX \[IX_ORDER_NAME\]/);
    expect(dropName).toBeGreaterThanOrEqual(0);
    expect(dropName).toBeLessThan(at(list, /DROP COLUMN \[NAME\]/));
    expect(at(list, /ADD \[FLAG\] char\(1\) NOT NULL DEFAULT 'N'/)).toBeLessThan(at(list, /^CREATE INDEX IX_ORDER_FLAG/));
    expect(list.filter(s => /^\s*#/.test(s))).toEqual([]);
  });

  test('a retyped column under an index has the index dropped and built again', () => {
    const list = migrate((e) => { e.fields[1].type = 'varchar'; });
    expect(at(list, /DROP INDEX \[IX_ORDER_NAME\]/)).toBeLessThan(at(list, /ALTER COLUMN \[NAME\] varchar\(20\) NOT NULL/));
    expect(at(list, /ALTER COLUMN \[NAME\]/)).toBeLessThan(at(list, /^CREATE INDEX IX_ORDER_NAME ON T_ORDER\(NAME\)/));
  });

  test('a longer column outside an index leaves the indexes alone', () => {
    expect(migrate((e) => { e.fields[5].len = 100; }).filter(s => /INDEX/.test(s))).toEqual([]);
  });

  test('every default constraint is looked up under a name of its own', () => {
    const script = alterScript(project([order()]), project([edit(order(), (e) => {
      e.fields[4].defaultValue = '1';
      e.fields = e.fields.filter(f => f.defKey !== 'NOTE');
    })]));
    expect(script.match(/DECLARE @df\d+/g)).toEqual(['DECLARE @df1', 'DECLARE @df2']);
  });
});
