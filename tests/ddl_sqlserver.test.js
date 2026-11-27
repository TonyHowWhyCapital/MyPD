import { parseSqlServerDdl } from '../src/lib/ddl/sqlserver';

const parse = text => parseSqlServerDdl(text);
const table = (result, name) => result.tables.find(t => t.defKey === name);
const field = (result, tableName, name) => table(result, tableName).fields.find(f => f.defKey === name);
const kinds = result => result.skipped.reduce((a, s) => ({ ...a, [s.kind]: (a[s.kind] || 0) + 1 }), {});
const sql = lines => lines.join('\n');

describe('CREATE TABLE', () => {
  test('reads columns with their type, length, nullability, identity and defaults', () => {
    const result = parse(sql([
      'CREATE TABLE Orders (',
      '  Id int IDENTITY(1,1) NOT NULL,',
      '  Code varchar(20) NOT NULL,',
      '  Title nvarchar(max) NULL,',
      '  Amount decimal(18,4) NOT NULL DEFAULT ((0)),',
      '  CreatedAt datetime2(3) NOT NULL CONSTRAINT DF_Orders_CreatedAt DEFAULT (SYSDATETIME()),',
      '  Opens time(0) NULL,',
      '  Flag bit NOT NULL CONSTRAINT DF_Flag DEFAULT (1),',
      "  Kind nchar(1) COLLATE Chinese_Taiwan_Stroke_CI_AS NOT NULL DEFAULT (N'A'),",
      '  Guid uniqueidentifier ROWGUIDCOL NOT NULL DEFAULT (newid()),',
      '  Ver rowversion,',
      '  Note nvarchar(200) SPARSE NULL',
      ')',
    ]));
    expect(result.tables).toHaveLength(1);
    const f = name => field(result, 'Orders', name);
    expect(f('Id')).toMatchObject({ type: 'int', len: '', autoIncrement: true, notNull: true });
    expect(f('Code')).toMatchObject({ type: 'varchar', len: 20, notNull: true, defaultValue: '' });
    expect(f('Title')).toMatchObject({ type: 'nvarchar(max)', len: '', notNull: false });
    expect(f('Amount')).toMatchObject({ type: 'decimal', len: 18, scale: 4, defaultValue: '0' });
    expect(f('CreatedAt')).toMatchObject({ type: 'datetime2', len: 3, defaultValue: 'SYSDATETIME()' });
    expect(f('Opens')).toMatchObject({ type: 'time', len: 0 });
    expect(f('Flag').defaultValue).toBe('1');
    expect(f('Kind')).toMatchObject({ type: 'nchar', len: 1, notNull: true, defaultValue: "N'A'" });
    expect(f('Guid')).toMatchObject({ type: 'uniqueidentifier', notNull: true, defaultValue: 'newid()' });
    expect(f('Ver').type).toBe('rowversion');
    expect(f('Note')).toMatchObject({ type: 'nvarchar', len: 200 });
  });

  test('bracketed and quoted names, a schema and spaces in names', () => {
    const result = parse(sql([
      'CREATE TABLE [Sales].[dbo].[Order Line] (',
      '  [Line No] [int] NOT NULL,',
      '  "Item]Name" [nvarchar](50) NULL,',
      '  [a]]b] int NULL',
      ') ON [PRIMARY]',
    ]));
    const t = table(result, 'Order Line');
    expect(t.schema).toBe('dbo');
    expect(t.fields.map(f => f.defKey)).toEqual(['Line No', 'Item]Name', 'a]b']);
    expect(t.fields[1]).toMatchObject({ type: 'nvarchar', len: 50 });
    expect(result.warnings).toEqual([]);
  });

  test('a table outside dbo keeps its name and is mentioned', () => {
    const result = parse('CREATE TABLE hr.Staff (Id int NOT NULL)');
    expect(result.tables.map(t => t.defKey)).toEqual(['Staff']);
    expect(result.warnings).toEqual([{ kind: 'schema', line: 1, detail: 'hr.Staff' }]);
  });

  test('defaults keep nested brackets, function calls and strings with ) -- and GO', () => {
    const result = parse(sql([
      'CREATE TABLE T (',
      "  A nvarchar(40) DEFAULT (N'x) -- GO'),",
      "  B int DEFAULT (isnull(abs((-1)), (2))),",
      "  C varchar(10) DEFAULT 'it''s',",
      '  D int DEFAULT -5,',
      '  E datetime DEFAULT getdate()',
      ')',
    ]));
    expect(field(result, 'T', 'A').defaultValue).toBe("N'x) -- GO'");
    expect(field(result, 'T', 'B').defaultValue).toBe('isnull(abs((-1)), (2))');
    expect(field(result, 'T', 'C').defaultValue).toBe("'it''s'");
    expect(field(result, 'T', 'D').defaultValue).toBe('-5');
    expect(field(result, 'T', 'E').defaultValue).toBe('getdate()');
  });

  test('table constraints: primary key marks columns, unique becomes an index, check and foreign key are counted', () => {
    const result = parse(sql([
      'CREATE TABLE Line (',
      '  OrderId int NULL, LineNo int NULL, Sku varchar(20) NOT NULL, Qty int,',
      '  CONSTRAINT PK_Line PRIMARY KEY CLUSTERED (OrderId ASC, LineNo DESC) WITH (PAD_INDEX = OFF, FILLFACTOR = 90) ON [PRIMARY],',
      '  CONSTRAINT UQ_Line_Sku UNIQUE NONCLUSTERED (Sku),',
      "  CONSTRAINT CK_Qty CHECK (Qty > 0 AND Sku <> ')'),",
      '  CONSTRAINT FK_Line_Order FOREIGN KEY (OrderId) REFERENCES dbo.Orders (Id) ON DELETE CASCADE ON UPDATE NO ACTION,',
      '  INDEX IX_Line_Qty NONCLUSTERED (Qty DESC)',
      ') ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]',
    ]));
    const t = table(result, 'Line');
    expect(t.fields.filter(f => f.primaryKey).map(f => f.defKey)).toEqual(['OrderId', 'LineNo']);
    expect(field(result, 'Line', 'OrderId').notNull).toBe(true);
    expect(t.indexes).toEqual([
      { defKey: 'UQ_Line_Sku', defName: '', unique: true, comment: '', fields: [{ fieldDefKey: 'Sku', ascOrDesc: 'A' }] },
      { defKey: 'IX_Line_Qty', defName: '', unique: false, comment: '', fields: [{ fieldDefKey: 'Qty', ascOrDesc: 'D' }] },
    ]);
    expect(kinds(result)).toEqual({ check: 1, foreignKey: 1 });
  });

  test('column constraints in any order', () => {
    const result = parse(sql([
      'CREATE TABLE P (',
      '  Id int CONSTRAINT PK_P PRIMARY KEY NONCLUSTERED IDENTITY(10, 5),',
      '  Code varchar(9) NOT NULL CONSTRAINT UQ_P_Code UNIQUE,',
      '  ParentId int NULL FOREIGN KEY REFERENCES P (Id),',
      '  Owner int REFERENCES dbo.Users,',
      '  Score int CHECK (Score >= 0) DEFAULT 0 NOT NULL',
      ')',
    ]));
    expect(field(result, 'P', 'Id')).toMatchObject({ primaryKey: true, notNull: true, autoIncrement: true });
    expect(table(result, 'P').indexes.map(i => [i.defKey, i.unique])).toEqual([['UQ_P_Code', true]]);
    expect(field(result, 'P', 'Score')).toMatchObject({ notNull: true, defaultValue: '0' });
    expect(kinds(result)).toEqual({ foreignKey: 2, check: 1 });
  });

  test('a computed column keeps its expression and is warned about', () => {
    const result = parse(sql([
      'CREATE TABLE C (',
      '  Qty int NOT NULL,',
      '  Price money NOT NULL,',
      '  Total AS (Qty * Price) PERSISTED,',
      '  Label AS Qty + 1',
      ')',
    ]));
    expect(field(result, 'C', 'Total')).toMatchObject({ type: '', computed: 'Qty * Price' });
    expect(field(result, 'C', 'Label').computed).toBe('Qty + 1');
    expect(result.warnings).toEqual([
      { kind: 'computed', line: 4, detail: 'C.Total' },
      { kind: 'computed', line: 5, detail: 'C.Label' },
    ]);
  });

  test('temp tables and table variables are not tables of the model', () => {
    const result = parse(sql([
      'CREATE TABLE #work (Id int);',
      'DECLARE @t TABLE (Id int);',
      'CREATE TABLE Real (Id int);',
    ]));
    expect(result.tables.map(t => t.defKey)).toEqual(['Real']);
    expect(result.skipped).toEqual([]);
  });
});

describe('batches and statements', () => {
  test('GO on its own line separates batches, also with a count, but not inside strings or comments', () => {
    const result = parse(sql([
      'CREATE TABLE A (Id int)',
      'GO',
      '/* GO',
      'GO */',
      "CREATE TABLE B (Note varchar(10) DEFAULT 'x',",
      "  Go int) -- GO",
      'go 3',
      'CREATE TABLE C (Id int)',
    ]));
    expect(result.tables.map(t => t.defKey)).toEqual(['A', 'B', 'C']);
    expect(result.tables.map(t => t.line)).toEqual([1, 5, 8]);
    expect(field(result, 'B', 'Go').type).toBe('int');
  });

  test('nested block comments are skipped as one comment', () => {
    const result = parse(sql([
      '/* outer /* inner */ still comment CREATE TABLE X (Id int) */',
      'CREATE TABLE Y (Id int)',
    ]));
    expect(result.tables.map(t => t.defKey)).toEqual(['Y']);
  });

  test('a statement it does not understand between two tables is skipped with its line', () => {
    const result = parse(sql([
      'CREATE TABLE First (Id int)',
      '',
      'FROBNICATE the widgets NOW',
      'CREATE TABLE Second (Id int);',
    ]));
    expect(result.tables.map(t => t.defKey)).toEqual(['First', 'Second']);
    expect(result.skipped).toEqual([{ kind: 'unknown', line: 3, text: 'FROBNICATE the widgets NOW' }]);
  });

  test('a CREATE TABLE it cannot read is skipped and the next table still arrives', () => {
    const result = parse(sql([
      'CREATE TABLE Broken (Id int, , )',
      'GO',
      'CREATE TABLE Fine (Id int)',
    ]));
    expect(result.tables.map(t => t.defKey)).toEqual(['Fine']);
    expect(result.skipped).toEqual([{ kind: 'unknown', line: 1, text: 'CREATE TABLE Broken (Id int, , )' }]);
  });

  test('line numbers count the lines of a CRLF file', () => {
    const result = parse(['-- header', '', 'CREATE TABLE A (Id int)', 'GO', 'NONSENSE', 'CREATE TABLE B (Id int)'].join('\r\n'));
    expect(result.tables.map(t => t.line)).toEqual([3, 6]);
    expect(result.skipped.map(s => [s.line, s.text])).toEqual([[5, 'NONSENSE']]);
  });

  test('a script with only views and procedures has no tables and says what it skipped', () => {
    const result = parse(sql([
      'CREATE VIEW dbo.V AS SELECT 1 AS One',
      'GO',
      'CREATE PROCEDURE dbo.P @x int AS',
      'BEGIN',
      '  CREATE TABLE #tmp (Id int);',
      '  INSERT INTO dbo.Log VALUES (1);',
      'END',
      'GO',
      'CREATE OR ALTER FUNCTION dbo.F() RETURNS int AS BEGIN RETURN 1 END',
      'GO',
      'CREATE TRIGGER trg ON dbo.T AFTER INSERT AS SELECT 1',
      'GO',
      'ALTER PROCEDURE dbo.P AS SELECT 2',
    ]));
    expect(result.tables).toEqual([]);
    expect(result.skipped.map(s => [s.kind, s.line])).toEqual([
      ['view', 1], ['procedure', 3], ['function', 9], ['trigger', 11], ['procedure', 13]]);
  });

  test('everything else is skipped quietly or counted by kind', () => {
    const result = parse(sql([
      'USE [Shop]',
      'SET ANSI_NULLS ON',
      'SET QUOTED_IDENTIFIER ON',
      "IF OBJECT_ID('dbo.T') IS NOT NULL DROP TABLE dbo.T",
      'PRINT N\'creating\'',
      'DECLARE @n int = 3;',
      'CREATE TABLE T (Id int)',
      "IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'U') BEGIN",
      '  CREATE TABLE U (Id int)',
      'END',
      "INSERT INTO T (Id) VALUES (1)",
      'UPDATE T SET Id = CASE WHEN Id > 0 THEN 1 ELSE 0 END WHERE Id = 1',
      'GRANT SELECT ON T TO reader',
      'CREATE SCHEMA hr',
      'CREATE TYPE dbo.Phone FROM varchar(20)',
      'EXEC dbo.DoSomething 1',
      'CREATE TABLE W (Id int)',
    ]));
    expect(result.tables.map(t => t.defKey)).toEqual(['T', 'U', 'W']);
    expect(kinds(result)).toEqual({ drop: 1, insert: 1, data: 1, grant: 1, schema: 1, type: 1, exec: 1 });
  });
});

describe('ALTER TABLE and CREATE INDEX', () => {
  test('SSMS style keys and defaults apply to a table created earlier', () => {
    const result = parse(sql([
      'USE [Shop]',
      'GO',
      'SET ANSI_NULLS ON',
      'GO',
      'CREATE TABLE [dbo].[Item](',
      '\t[Id] [int] IDENTITY(1,1) NOT NULL,',
      '\t[Name] [nvarchar](50) NOT NULL,',
      '\t[Qty] [int] NOT NULL,',
      ' CONSTRAINT [PK_Item] PRIMARY KEY CLUSTERED ',
      '(',
      '\t[Id] ASC',
      ')WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON) ON [PRIMARY]',
      ') ON [PRIMARY]',
      'GO',
      'ALTER TABLE [dbo].[Item] ADD  CONSTRAINT [DF_Item_Qty]  DEFAULT ((0)) FOR [Qty]',
      'GO',
      "ALTER TABLE [dbo].[Item] ADD  DEFAULT (N'') FOR [Name]",
      'GO',
      'ALTER TABLE [dbo].[Item]  WITH CHECK ADD  CONSTRAINT [FK_Item_Cat] FOREIGN KEY([Id]) REFERENCES [dbo].[Cat] ([Id])',
      'GO',
      'ALTER TABLE [dbo].[Item] CHECK CONSTRAINT [FK_Item_Cat]',
      'GO',
      'ALTER TABLE [dbo].[Item] ADD [Price] [money] NULL, [Sku] varchar(9) NOT NULL',
      'GO',
      'ALTER TABLE [dbo].[Item] DROP COLUMN [Old]',
      'GO',
      'ALTER TABLE [dbo].[Missing] ADD CONSTRAINT PK_M PRIMARY KEY (Id)',
    ]));
    const t = table(result, 'Item');
    expect(field(result, 'Item', 'Id')).toMatchObject({ primaryKey: true, autoIncrement: true });
    expect(field(result, 'Item', 'Qty').defaultValue).toBe('0');
    expect(field(result, 'Item', 'Name').defaultValue).toBe("N''");
    expect(t.fields.map(f => f.defKey)).toEqual(['Id', 'Name', 'Qty', 'Price', 'Sku']);
    expect(field(result, 'Item', 'Sku')).toMatchObject({ type: 'varchar', len: 9, notNull: true });
    expect(result.skipped.map(s => [s.kind, s.line])).toEqual([['foreignKey', 19], ['alter', 25], ['alter', 27]]);
  });

  test('ALTER TABLE ADD CONSTRAINT PRIMARY KEY marks the key columns', () => {
    const result = parse(sql([
      'CREATE TABLE K (A int NULL, B int NULL, C int)',
      'ALTER TABLE K ADD CONSTRAINT PK_K PRIMARY KEY NONCLUSTERED (A, B);',
    ]));
    expect(table(result, 'K').fields.map(f => [f.primaryKey, f.notNull])).toEqual([[true, true], [true, true], [false, false]]);
  });

  test('CREATE INDEX becomes an index of its table; INCLUDE, WHERE and options are ignored', () => {
    const result = parse(sql([
      'CREATE TABLE dbo.Cal (Mic char(4), Day date, Kind char(1), Ok bit)',
      'GO',
      'CREATE NONCLUSTERED INDEX IX_Cal_Day ON dbo.Cal (Day DESC, Mic)',
      '    INCLUDE (Kind, Ok) WHERE Ok = 1 WITH (ONLINE = ON) ON [PRIMARY];',
      'CREATE UNIQUE INDEX UX_Cal ON [dbo].[Cal] ([Mic], [Day])',
      'CREATE INDEX IX_Other ON dbo.Elsewhere (Id)',
      'CREATE COLUMNSTORE INDEX CS_Cal ON dbo.Cal (Mic)',
    ]));
    expect(table(result, 'Cal').indexes).toEqual([
      {
        defKey: 'IX_Cal_Day', defName: '', unique: false, comment: '',
        fields: [{ fieldDefKey: 'Day', ascOrDesc: 'D' }, { fieldDefKey: 'Mic', ascOrDesc: 'A' }],
      },
      {
        defKey: 'UX_Cal', defName: '', unique: true, comment: '',
        fields: [{ fieldDefKey: 'Mic', ascOrDesc: 'A' }, { fieldDefKey: 'Day', ascOrDesc: 'A' }],
      },
    ]);
    expect(result.skipped.map(s => [s.kind, s.line])).toEqual([['index', 6], ['index', 7]]);
  });
});

describe('descriptions', () => {
  test('literal sp_addextendedproperty calls, named and positional, set table and column remarks', () => {
    const result = parse(sql([
      'CREATE TABLE [dbo].[Cust] ([Id] int, [Name] nvarchar(20))',
      'GO',
      "EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'客戶;往來對象' , @level0type=N'SCHEMA',@level0name=N'dbo', @level1type=N'TABLE',@level1name=N'Cust'",
      'GO',
      "EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'名稱' , @level0type=N'SCHEMA',@level0name=N'dbo', @level1type=N'TABLE',@level1name=N'Cust', @level2type=N'COLUMN',@level2name=N'Name'",
      "EXEC sp_addextendedproperty 'MS_Description', '代號', 'SCHEMA', dbo, 'table', Cust, 'column', Id;",
      "EXEC sp_addextendedproperty N'Other', N'ignored', 'SCHEMA', dbo, 'table', Cust, null, null;",
      "EXEC sp_addextendedproperty 'MS_Description', 'nobody', 'SCHEMA', dbo, 'table', Ghost, null, null;",
    ]));
    expect(table(result, 'Cust').remark).toBe('客戶;往來對象');
    expect(field(result, 'Cust', 'Name').remark).toBe('名稱');
    expect(field(result, 'Cust', 'Id').remark).toBe('代號');
    expect(result.skipped).toEqual([]);
  });
});
