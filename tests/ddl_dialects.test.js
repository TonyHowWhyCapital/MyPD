import shopTemplate from '../src/lib/template/电商商城.pdma.json';
import { DDL_DIALECTS, defaultDialect, dialectOf, sqlServerTables, importReport } from '../src/lib/ddl/dialects';
import { parseSqlServerDdl } from '../src/lib/ddl/sqlserver';

const clone = x => JSON.parse(JSON.stringify(x));
const withDefaultDb = (defKey) => {
  const project = clone(shopTemplate);
  project.profile.default.db = project.profile.dataTypeSupports.find(s => s.defKey === defKey).id;
  return project;
};

describe('default dialect', () => {
  test('follows the default database of the project', () => {
    expect(defaultDialect(withDefaultDb('SQLServer'), 'generic')).toBe('sqlserver');
    expect(defaultDialect(withDefaultDb('MYSQL'), 'sqlserver')).toBe('generic');
  });

  test('else the one used last, else the generic parser', () => {
    expect(defaultDialect(withDefaultDb('ORACLE'), 'sqlserver')).toBe('sqlserver');
    expect(defaultDialect(withDefaultDb('ORACLE'), 'gone')).toBe('generic');
    expect(defaultDialect({}, undefined)).toBe('generic');
  });

  test('every entry has a key, a label and a parser, and unknown keys fall back', () => {
    DDL_DIALECTS.forEach(d => expect([typeof d.key, typeof d.label, typeof d.parse])
      .toEqual(['string', 'string', 'function']));
    expect(dialectOf('nope').key).toBe('generic');
  });
});

describe('SQL Server entry', () => {
  const SCRIPT = [
    'CREATE TABLE dbo.Cust (Id int NOT NULL PRIMARY KEY, Name nvarchar(20) NULL, Total AS (Id * 2),',
    '  CHECK (Id > 0))',
    "EXEC sp_addextendedproperty 'MS_Description', N'客戶;往來對象', 'SCHEMA', dbo, 'table', Cust, null, null;",
    "EXEC sp_addextendedproperty 'MS_Description', N'名稱', 'SCHEMA', dbo, 'table', Cust, 'column', Name;",
    'HELLO',
  ].join('\n');

  test('reads the file and splits remarks by the project rule', async () => {
    const project = withDefaultDb('SQLServer');
    const result = await dialectOf('sqlserver').parse('/x.sql', {
      dataSource: project,
      readFile: path => (path === '/x.sql' ? Buffer.from([0xff, 0xfe, ...Buffer.from(SCRIPT, 'utf16le')]) : null),
    });
    expect(result.status).toBe('SUCCESS');
    const [cust] = result.body;
    expect([cust.defKey, cust.defName, cust.comment]).toEqual(['Cust', '客戶', '往來對象']);
    expect(cust.fields.map(f => [f.defKey, f.defName, f.comment, f.type, f.len, f.primaryKey])).toEqual([
      ['Id', '', '', 'int', '', true],
      ['Name', '名稱', '', 'nvarchar', 20, false],
      ['Total', '', 'AS (Id * 2)', '', '', false],
    ]);
    expect(result.report).toEqual({
      tables: 1,
      skipped: [{ kind: 'check', count: 1 }, { kind: 'unknown', count: 1 }],
      unknown: [{ kind: 'unknown', line: 5, text: 'HELLO' }],
      warnings: [{ kind: 'computed', line: 1, detail: 'Cust.Total' }],
    });
  });

  test('a project that does not split remarks keeps the whole remark as the name', () => {
    const project = withDefaultDb('SQLServer');
    project.profile.sql = { ...(project.profile.sql || {}), remarkSplit: false };
    const [cust] = sqlServerTables(parseSqlServerDdl(SCRIPT), project);
    expect([cust.defName, cust.comment]).toEqual(['客戶;往來對象', '']);
  });

  test('nothing skipped gives an empty report', () => {
    expect(importReport(parseSqlServerDdl('CREATE TABLE A (Id int)')))
      .toEqual({ tables: 1, skipped: [], unknown: [], warnings: [] });
  });

  test('the generic entry hands the file to the engine unchanged', async () => {
    const seen = [];
    const result = await dialectOf('generic').parse('/y.sql', {
      runEngine: (path) => { seen.push(path); return Promise.resolve({ status: 'FAILED', body: 'x' }); },
    });
    expect(seen).toEqual(['/y.sql']);
    expect(result).toEqual({ status: 'FAILED', body: 'x' });
  });
});
