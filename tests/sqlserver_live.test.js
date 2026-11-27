// The scripts MyPD writes for SQL Server, run on a real server.
//
// MYPD_MSSQL_CONTAINER=<docker container running mssql/server> MYPD_MSSQL_PASSWORD=<sa password>
// Every test works in a database of its own and drops it afterwards.
const { execFileSync } = require('child_process');
const { _getAllDataSQLByFilter } = require('../src/lib/utils');
const { packageChanges, getChanges } = require('../src/lib/datasource_version_util');
const { splitStatements } = require('../src/lib/ddl_statements');
const emptyProject = require('../src/lib/template/empty.json');

const container = process.env.MYPD_MSSQL_CONTAINER;
const password = process.env.MYPD_MSSQL_PASSWORD || '';

// throws what the server answered when a statement fails
const sqlcmd = (database, sql) => {
  try {
    return execFileSync('docker', ['exec', '-i', container, '/opt/mssql-tools18/bin/sqlcmd',
      '-S', 'localhost', '-U', 'sa', '-P', password, '-C', '-b', '-f', '65001', '-h', '-1', '-W',
      '-s', '|', '-d', database, '-i', '/dev/stdin'],
    { input: `SET NOCOUNT ON;\n${sql}\n`, stdio: 'pipe' }).toString().trim();
  } catch (e) {
    throw new Error(`${e.stdout}${e.stderr}\n${sql}`);
  }
};
// -> the rows of a query, each a list of column texts
const rows = (database, sql) => sqlcmd(database, sql).split('\n').filter(Boolean)
  .map(line => line.split('|'));
// the way the app sends a script: one statement after the other
const runSplit = (database, script) => splitStatements(script, 'mssql')
  .forEach(statement => sqlcmd(database, statement));

const field = (defKey, type, more = {}) => ({
  id: `f-${defKey}`,
  defKey,
  defName: '',
  comment: '',
  domain: '',
  type,
  len: '',
  scale: '',
  primaryKey: false,
  notNull: false,
  autoIncrement: false,
  defaultValue: '',
  hideInGraph: false,
  refDict: '',
  baseType: '',
  extProps: {},
  ...more,
});
const index = (defKey, keys, unique = false) => ({
  id: `i-${defKey}`,
defKey,
defName: '',
unique,
comment: '',
  fields: keys.map(k => ({ id: `if-${defKey}-${k}`, fieldDefKey: `f-${k}`, ascOrDesc: 'A' })),
});
const order = () => ({
  id: 'e-order',
  defKey: 'T_ORDER',
  defName: '訂單',
  comment: '每筆委託一列',
  properties: {},
  fields: [
    field('ID', 'int', { primaryKey: true, notNull: true }),
    field('NAME', 'nvarchar', { len: 20, notNull: true, defName: '名稱', comment: '客戶的名稱' }),
    field('OPEN_AT', 'time', { len: 0 }),
    field('SEEN_AT', 'datetime2', { len: 3 }),
    field('QTY', 'int', { defaultValue: '0', notNull: true }),
    field('NOTE', 'nvarchar', { len: 50, defaultValue: "'none'" }),
  ],
  indexes: [index('IX_ORDER_NAME', ['NAME'])],
  correlations: [],
});
// a new project, SQL Server its database, holding `entities`
const project = (entities) => {
  const ds = JSON.parse(JSON.stringify(emptyProject));
  const db = ds.profile.dataTypeSupports.find(s => s.defKey === 'SQLServer').id;
  return { ...ds, entities, profile: { ...ds.profile, default: { ...ds.profile.default, db } } };
};
const dbOf = ds => ds.profile.default.db;
const createScript = ds => _getAllDataSQLByFilter(ds, dbOf(ds), ['createTable', 'createIndex']);
const alterScript = (before, after) => getChanges(
  packageChanges(after, before, dbOf(after)), after);
const edit = (entity, change) => {
  const next = JSON.parse(JSON.stringify(entity));
  change(next);
  return next;
};
const column = (database, name) => rows(database, `SELECT t.name, c.max_length, c.scale, c.is_nullable,
  ISNULL(d.definition, '') FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
  LEFT JOIN sys.default_constraints d ON d.object_id = c.default_object_id
  WHERE c.object_id = OBJECT_ID(N'dbo.T_ORDER') AND c.name = N'${name}'`)[0];
const indexes = database => rows(database, `SELECT i.name, i.is_unique, STRING_AGG(c.name, ',')
  WITHIN GROUP (ORDER BY ic.key_ordinal) FROM sys.indexes i
  JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
  JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
  WHERE i.object_id = OBJECT_ID(N'dbo.T_ORDER') AND i.is_primary_key = 0
  GROUP BY i.name, i.is_unique ORDER BY i.name`);
// the description of the table, or of one of its columns
const description = (database, columnName) => rows(database, `SELECT CAST(value AS nvarchar(200))
  FROM sys.fn_listextendedproperty(N'MS_Description', N'SCHEMA', N'dbo', N'TABLE', N'T_ORDER',
  ${columnName ? `N'COLUMN', N'${columnName}'` : 'NULL, NULL'})`).map(r => r[0])[0];

(container ? describe : describe.skip)('SQL Server scripts on a live server', () => {
  let database;
  let serial = 0;
  beforeEach(() => {
    serial += 1;
    database = `mypd_live_${process.pid}_${serial}`;
    sqlcmd('master', `CREATE DATABASE ${database};`);
  });
  afterEach(() => {
    sqlcmd('master', `ALTER DATABASE ${database} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${database};`);
  });
  // -> the database after `before` was created and the changes to `after` were applied
  const migrate = (change, run = sqlcmd) => {
    const before = project([order()]);
    const after = project([edit(order(), change)]);
    run(database, createScript(before));
    const script = alterScript(before, after);
    run(database, script);
    return script;
  };

  test('CREATE TABLE keeps a precision of 0 and writes the descriptions in full', () => {
    sqlcmd(database, createScript(project([order()])));
    expect(column(database, 'OPEN_AT').slice(0, 3)).toEqual(['time', '3', '0']);
    expect(column(database, 'SEEN_AT').slice(0, 3)).toEqual(['datetime2', '7', '3']);
    expect(column(database, 'NAME').slice(0, 2)).toEqual(['nvarchar', '40']);
    expect(description(database)).toBe('訂單;每筆委託一列');
    expect(description(database, 'NAME')).toBe('名稱;客戶的名稱');
    expect(indexes(database)).toEqual([['IX_ORDER_NAME', '0', 'NAME']]);
  });

  test('a description may hold a quote', () => {
    const entity = edit(order(), (e) => { e.fields[1].comment = "the customer's name"; });
    sqlcmd(database, createScript(project([entity])));
    expect(description(database, 'NAME')).toBe("名稱;the customer's name");
  });

  test('an index that changed, one that went and one that came', () => {
    const before = project([edit(order(), (e) => { e.indexes.push(index('IX_ORDER_QTY', ['QTY'])); })]);
    const after = project([edit(order(), (e) => {
      e.indexes = [{ ...index('IX_ORDER_NAME', ['NAME', 'QTY'], true), id: 'i-IX_ORDER_NAME' },
        index('IX_ORDER_NOTE', ['NOTE'])];
    })]);
    sqlcmd(database, createScript(before));
    const script = alterScript(before, after);
    expect(script).not.toMatch(/^\s*#/m);
    sqlcmd(database, script);
    expect(indexes(database)).toEqual([['IX_ORDER_NAME', '1', 'NAME,QTY'], ['IX_ORDER_NOTE', '0', 'NOTE']]);
  });

  test('a column gets another default, loses its default, and one gets its first', () => {
    migrate((e) => {
      e.fields[4].defaultValue = '1';
      e.fields[5].defaultValue = '';
      e.fields[2].defaultValue = "'09:00'";
    });
    expect(column(database, 'QTY')).toEqual(['int', '4', '0', '0', '((1))']);
    expect(column(database, 'NOTE')[4]).toBe('');
    expect(column(database, 'OPEN_AT')[4]).toBe("('09:00')");
  });

  test('a column with a default changes its type and length', () => {
    migrate((e) => {
      e.fields[4].type = 'bigint';
      e.fields[5].len = 100;
      e.fields[2].len = 3;
    });
    expect(column(database, 'QTY')).toEqual(['bigint', '8', '0', '0', '((0))']);
    expect(column(database, 'NOTE')).toEqual(['nvarchar', '200', '0', '1', "('none')"]);
    expect(column(database, 'OPEN_AT').slice(0, 3)).toEqual(['time', '4', '3']);
  });

  test('a column with a default is dropped, one is added with a description', () => {
    migrate((e) => {
      e.fields = e.fields.filter(f => f.defKey !== 'QTY');
      e.fields.push(field('CLOSE_AT', 'time', { len: 0, defName: '收盤時間', comment: "交易所's 當地時間" }));
      e.fields.push(field('FLAG', 'char', { len: 1, defaultValue: "'N'", notNull: true }));
    });
    expect(column(database, 'QTY')).toBeUndefined();
    expect(column(database, 'CLOSE_AT').slice(0, 3)).toEqual(['time', '3', '0']);
    expect(description(database, 'CLOSE_AT')).toBe("收盤時間;交易所's 當地時間");
    expect(column(database, 'FLAG')).toEqual(['char', '1', '0', '0', "('N')"]);
  });

  test('the table gets another name and description', () => {
    const before = project([order()]);
    const after = project([edit(order(), (e) => { e.defName = '委託單'; e.comment = "it's 中文"; })]);
    sqlcmd(database, createScript(before));
    sqlcmd(database, alterScript(before, after));
    expect(description(database)).toBe("委託單;it's 中文");
  });

  test('a column gets another description, one gets its first', () => {
    migrate((e) => {
      e.fields[1].defName = '客戶名稱';
      e.fields[4].comment = "下單的數量, it's a count";
    });
    expect(description(database, 'NAME')).toBe('客戶名稱;客戶的名稱');
    expect(description(database, 'QTY')).toBe("下單的數量, it's a count");
    expect(column(database, 'QTY')).toEqual(['int', '4', '0', '0', '((0))']);
  });

  test('a column is renamed and changed at once', () => {
    migrate((e) => {
      e.fields[5].defKey = 'MEMO';
      e.fields[5].len = 200;
      e.fields[5].defaultValue = "'-'";
    });
    expect(column(database, 'NOTE')).toBeUndefined();
    expect(column(database, 'MEMO')).toEqual(['nvarchar', '400', '0', '1', "('-')"]);
  });

  test('a column under an index changes its type, the index stays', () => {
    migrate((e) => { e.fields[1].type = 'varchar'; e.fields[1].len = 30; });
    expect(column(database, 'NAME').slice(0, 4)).toEqual(['varchar', '30', '0', '0']);
    expect(indexes(database)).toEqual([['IX_ORDER_NAME', '0', 'NAME']]);
  });

  test('the script also works sent statement by statement, the way the app applies it', () => {
    migrate((e) => {
      e.fields[4].defaultValue = '1';
      e.fields[4].type = 'bigint';
      e.fields[3].defName = '最後看到的時間';
      e.fields = e.fields.filter(f => f.defKey !== 'NAME' && f.defKey !== 'NOTE');
      e.fields.push(field('FLAG', 'char', { len: 1, defaultValue: "'N'", notNull: true, defName: '旗標' }));
      e.indexes = [index('IX_ORDER_FLAG', ['FLAG'])];
      e.defName = '委託單';
    }, runSplit);
    expect(column(database, 'QTY')).toEqual(['bigint', '8', '0', '0', '((1))']);
    expect(column(database, 'NAME')).toBeUndefined();
    expect(column(database, 'NOTE')).toBeUndefined();
    expect(description(database, 'FLAG')).toBe('旗標');
    expect(description(database, 'SEEN_AT')).toBe('最後看到的時間');
    expect(description(database)).toBe('委託單;每筆委託一列');
    expect(indexes(database)).toEqual([['IX_ORDER_FLAG', '0', 'FLAG']]);
  });

  test('the same changes run as one script, the way it is pasted into a query window', () => {
    migrate((e) => {
      e.fields[4].defaultValue = '1';
      e.fields[5].defaultValue = "'-'";
      e.fields[2].defaultValue = "'09:00'";
      e.fields = e.fields.filter(f => f.defKey !== 'NAME');
      e.indexes = [];
    });
    expect(column(database, 'QTY')[4]).toBe('((1))');
    expect(column(database, 'NOTE')[4]).toBe("('-')");
    expect(column(database, 'OPEN_AT')[4]).toBe("('09:00')");
    expect(indexes(database)).toEqual([]);
  });
});
