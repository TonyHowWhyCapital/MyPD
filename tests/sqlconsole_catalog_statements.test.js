import { placeholder, statementText } from '../src/lib/sqlconsole/catalog/statements';
import { splitStatements } from '../src/lib/ddl_statements';
import { dangers } from '../src/lib/sqlconsole/danger';
import { toUnits } from '../src/lib/sqlconsole/units';
import { outlineOf, refOf } from './sqlconsole_catalog_fixtures';

const col = (name, type, key = null) => ({
  name, type, nullable: true, key, comment: '',
});
const param = (name, type, mode = 'in') => ({ name, type, mode });
const tableDetails = columns => ({
  kind: 'table', columns, indexes: [], keys: [],
});
const routine = (params, returns = 'none') => ({ kind: 'routine', params, returns });

// the table and the procedure of the design, as each dialect names and types them
const CASES = {
  mssql: {
    outline: outlineOf({ dialect: 'mssql', schemas: ['dbo', 'sales'] }),
    table: ['sales', 'orders'],
    columns: [col('id', 'int', 'primary'), col('customer_id', 'int'), col('note', 'varchar(200)')],
    proc: ['sales', 'close_month'],
    // as mypd.Catalog reads it: sys.parameters knows only is_output, and OUTPUT takes a value too
    params: [param('@p_from', 'date'), param('@p_to', 'date'), param('@p_total', 'numeric', 'inout')],
    fn: ['sales', 'order_total'],
    fnParams: [param('@p_id', 'int')],
  },
  mysql: {
    outline: outlineOf({ dialect: 'mysql', schemas: null }),
    table: [null, 'orders'],
    columns: [col('id', 'int', 'primary'), col('customer_id', 'int'), col('note', 'varchar(200)')],
    proc: [null, 'close_month'],
    params: [param('p_from', 'date'), param('p_to', 'date'), param('p_total', 'numeric', 'out')],
    fn: [null, 'order_total'],
    fnParams: [param('p_id', 'int')],
  },
  postgresql: {
    outline: outlineOf({ dialect: 'postgresql', schemas: ['public', 'sales'] }),
    table: ['sales', 'orders'],
    columns: [col('id', 'int', 'primary'), col('customer_id', 'int'), col('note', 'varchar(200)')],
    proc: ['sales', 'close_month'],
    params: [param('p_from', 'date'), param('p_to', 'date'), param('p_total', 'numeric', 'out')],
    fn: ['sales', 'order_total'],
    fnParams: [param('p_id', 'integer')],
  },
  oracle: {
    outline: outlineOf({ dialect: 'oracle', schemas: ['APP', 'SALES'] }),
    table: ['SALES', 'ORDERS'],
    columns: [col('ID', 'NUMBER', 'primary'), col('CUSTOMER_ID', 'NUMBER'), col('NOTE', 'VARCHAR2')],
    proc: ['SALES', 'CLOSE_MONTH'],
    params: [param('P_FROM', 'DATE'), param('P_TO', 'DATE'), param('P_TOTAL', 'NUMBER', 'out')],
    fn: ['SALES', 'ORDER_TOTAL'],
    fnParams: [param('P_ID', 'NUMBER')],
  },
  sqlite: {
    outline: outlineOf({ dialect: 'sqlite', schemas: null }),
    table: [null, 'orders'],
    columns: [col('id', 'integer', 'primary'), col('customer_id', 'integer'), col('note', 'text')],
  },
  generic: {
    outline: outlineOf({ dialect: 'generic', schemas: ['PUBLIC'] }),
    table: ['SALES', 'ORDERS'],
    columns: [col('ID', 'INT', 'primary'), col('CUSTOMER_ID', 'INT'), col('NOTE', 'VARCHAR')],
    proc: ['SALES', 'CLOSE_MONTH'],
    params: [param('P_FROM', 'DATE'), param('P_TO', 'DATE'), param('P_TOTAL', 'NUMERIC', 'out')],
    fn: ['SALES', 'ORDER_TOTAL'],
    fnParams: [param('P_ID', 'INT')],
  },
};
const OBJECT_OF = { table: 'table', procedure: 'proc', function: 'fn' };
const form = (dialect, which, kind = 'table') => {
  const c = CASES[dialect];
  const [schema, name] = c[OBJECT_OF[kind]];
  return statementText(which, refOf(kind, schema, name), kind === 'table'
    ? tableDetails(c.columns)
    : routine(kind === 'procedure' ? c.params : c.fnParams), c.outline);
};

describe('the statements on a table with a key, on every dialect', () => {
  test.each([
    ['mssql', 'sales.orders', 'id', 'customer_id', 'note', ['<id int>', '<customer_id int>', '<note varchar(200)>']],
    ['mysql', 'orders', 'id', 'customer_id', 'note', ['<id int>', '<customer_id int>', '<note varchar(200)>']],
    ['postgresql', 'sales.orders', 'id', 'customer_id', 'note', ['<id int>', '<customer_id int>', '<note varchar(200)>']],
    ['oracle', 'SALES.ORDERS', 'ID', 'CUSTOMER_ID', 'NOTE', ['<ID NUMBER>', '<CUSTOMER_ID NUMBER>', '<NOTE VARCHAR2>']],
    ['sqlite', 'orders', 'id', 'customer_id', 'note', ['<id integer>', '<customer_id integer>', '<note text>']],
    ['generic', 'SALES.ORDERS', 'ID', 'CUSTOMER_ID', 'NOTE', ['<ID INT>', '<CUSTOMER_ID INT>', '<NOTE VARCHAR>']],
  ])('%s', (dialect, name, id, customer, note, [hId, hCustomer, hNote]) => {
    expect(form(dialect, 'select')).toBe(`SELECT ${id}, ${customer}, ${note}\nFROM ${name};`);
    expect(form(dialect, 'insert')).toBe(
      `INSERT INTO ${name} (${id}, ${customer}, ${note})\nVALUES (${hId}, ${hCustomer}, ${hNote});`);
    expect(form(dialect, 'update')).toBe(
      `UPDATE ${name}\nSET ${customer} = ${hCustomer},\n    ${note} = ${hNote}\nWHERE ${id} = ${hId};`);
    expect(form(dialect, 'delete')).toBe(`DELETE FROM ${name}\nWHERE ${id} = ${hId};`);
  });
});

describe('the call of a procedure with an OUT parameter, on every dialect', () => {
  test('SQL Server declares the variable, passes it OUTPUT and shows it', () => {
    expect(form('mssql', 'call', 'procedure')).toBe([
      'DECLARE @p_total numeric;',
      'EXEC sales.close_month @p_from = <@p_from date>, @p_to = <@p_to date>, @p_total = @p_total OUTPUT;',
      'SELECT @p_total AS p_total;',
    ].join('\n'));
  });

  test('MySQL passes a user variable and shows it', () => {
    expect(form('mysql', 'call', 'procedure')).toBe([
      'CALL close_month(<p_from date>, <p_to date>, @p_total);',
      'SELECT @p_total AS p_total;',
    ].join('\n'));
  });

  test('PostgreSQL gives NULL for an OUT parameter', () => {
    expect(form('postgresql', 'call', 'procedure')).toBe(
      'CALL sales.close_month(<p_from date>, <p_to date>, NULL);');
  });

  test('Oracle calls it from a block, in named notation, with a variable for the OUT parameter', () => {
    expect(form('oracle', 'call', 'procedure')).toBe([
      'DECLARE',
      '  v_P_TOTAL NUMBER;',
      'BEGIN',
      '  SALES.CLOSE_MONTH(P_FROM => <P_FROM DATE>, P_TO => <P_TO DATE>, P_TOTAL => v_P_TOTAL);',
      'END;',
    ].join('\n'));
  });

  test('a generic database is asked with CALL and every parameter', () => {
    expect(form('generic', 'call', 'procedure')).toBe(
      'CALL SALES.CLOSE_MONTH(<P_FROM DATE>, <P_TO DATE>, <P_TOTAL NUMERIC>);');
  });
});

describe('the call of a function', () => {
  test.each([
    ['mssql', 'SELECT sales.order_total(<@p_id int>);'],
    ['mysql', 'SELECT order_total(<p_id int>);'],
    ['postgresql', 'SELECT * FROM sales.order_total(<p_id integer>);'],
    ['oracle', 'SELECT SALES.ORDER_TOTAL(<P_ID NUMBER>) FROM DUAL;'],
    ['generic', 'SELECT SALES.ORDER_TOTAL(<P_ID INT>);'],
  ])('%s', (dialect, text) => {
    expect(form(dialect, 'call', 'function')).toBe(text);
  });

  test('on SQL Server one that returns a table is read with FROM, and the working schema is kept', () => {
    const ref = refOf('function', 'dbo', 'order_lines');
    const at = returns => statementText('call', ref, routine([param('@id', 'int')], returns),
      CASES.mssql.outline);
    expect(at('table')).toBe('SELECT * FROM dbo.order_lines(<@id int>);');
    expect(at('scalar')).toBe('SELECT dbo.order_lines(<@id int>);');
  });

  test('on PostgreSQL its OUT parameters are not passed, and a parameter with no name is its type', () => {
    const ref = refOf('function', 'public', 'f', { specific: 'integer, text' });
    const text = statementText('call', ref, routine([
      param(null, 'integer'), param(null, 'text', 'inout'), param('total', 'numeric', 'out'),
    ], 'table'), CASES.postgresql.outline);
    expect(text).toBe('SELECT * FROM f(<integer>, <text>);');
  });
});

describe('INOUT parameters', () => {
  const inout = [param('a', 'int', 'inout'), param('b', 'int')];
  const call = (dialect, names = inout) => statementText('call', refOf('procedure', null,
    dialect === 'oracle' ? 'P' : 'p'), routine(names), outlineOf({ dialect, schemas: null }));

  test('take a value in and give it back', () => {
    expect(call('mysql')).toBe([
      'SET @a = <a int>;', 'CALL p(@a, <b int>);', 'SELECT @a AS a;'].join('\n'));
    // SQL Server's is the exception: every OUTPUT parameter is one, so its variable gets no value
    expect(call('mssql', [param('@a', 'int', 'inout')])).toBe([
      'DECLARE @a int;', 'EXEC p @a = @a OUTPUT;', 'SELECT @a AS a;'].join('\n'));
    expect(call('postgresql')).toBe('CALL p(<a int>, <b int>);');
    expect(call('oracle', [param('A', 'NUMBER', 'inout'), param('B', 'NUMBER')])).toBe([
      'DECLARE', '  v_A NUMBER := <A NUMBER>;', 'BEGIN', '  P(A => v_A, B => <B NUMBER>);', 'END;',
    ].join('\n'));
  });

  test('a procedure with nothing to give back is a plain call', () => {
    expect(call('mssql', [param('@x', 'int')])).toBe('EXEC p @x = <@x int>;');
    expect(call('oracle', [param('X', 'NUMBER')])).toBe('BEGIN\n  P(X => <X NUMBER>);\nEND;');
    expect(call('mysql', [])).toBe('CALL p();');
    expect(call('mssql', [])).toBe('EXEC p;');
  });

  test('Oracle gives a variable of a text type the length it must have', () => {
    expect(call('oracle', [param('T', 'VARCHAR2', 'out')])).toContain('v_T VARCHAR2(4000);');
  });
});

describe('the names in them are written as stored', () => {
  test('a name with a capital on PostgreSQL, a reserved word, a space', () => {
    const outline = CASES.postgresql.outline;
    const text = statementText('select', refOf('table', 'sales', 'Orders'), tableDetails([
      col('OrderId', 'int', 'primary'), col('order', 'int'), col('a b', 'int')]), outline);
    expect(text).toBe('SELECT "OrderId", "order", "a b"\nFROM sales."Orders";');
    expect(statementText('delete', refOf('table', 'sales', 'Orders'),
      tableDetails([col('OrderId', 'int', 'primary')]), outline))
      .toBe('DELETE FROM sales."Orders"\nWHERE "OrderId" = <OrderId int>;');
  });

  test('SQL Server brackets a reserved word, and a table of the working schema has no schema', () => {
    const outline = CASES.mssql.outline;
    expect(statementText('select', refOf('table', 'dbo', 'Plan'), tableDetails([col('Order', 'int')]),
      outline)).toBe('SELECT [Order]\nFROM [Plan];');
  });
});

describe('what a WHERE has to hold', () => {
  const outline = CASES.postgresql.outline;
  const run = (which, columns) => statementText(which, refOf('table', 'public', 't'),
    tableDetails(columns), outline);

  test('a composite key is every part of it, one to a line', () => {
    const columns = [col('a', 'int', 'primary'), col('b', 'int', 'primary'), col('c', 'int')];
    expect(run('delete', columns)).toBe('DELETE FROM t\nWHERE a = <a int>\n  AND b = <b int>;');
    expect(run('update', columns)).toBe(
      'UPDATE t\nSET c = <c int>\nWHERE a = <a int>\n  AND b = <b int>;');
  });

  test('without a key it is every column that can be compared, never none', () => {
    const columns = [col('a', 'int'), col('doc', 'text'), col('b', 'varchar(5)'), col('pic', 'bytea')];
    expect(run('delete', columns)).toBe('DELETE FROM t\nWHERE a = <a int>\n  AND b = <b varchar(5)>;');
    expect(run('update', columns)).toBe([
      'UPDATE t', 'SET a = <a int>,', '    doc = <doc text>,', '    b = <b varchar(5)>,',
      '    pic = <pic bytea>', 'WHERE a = <a int>', '  AND b = <b varchar(5)>;'].join('\n'));
    expect(run('delete', [col('doc', 'text')])).toBe('DELETE FROM t\nWHERE <condition>;');
  });

  test('a table that is all key is still updated by something', () => {
    const columns = [col('a', 'int', 'primary'), col('b', 'int', 'primary')];
    expect(run('update', columns)).toBe(
      'UPDATE t\nSET a = <a int>,\n    b = <b int>\nWHERE a = <a int>\n  AND b = <b int>;');
  });

  test('a view is read, and a table with no column is read with a star', () => {
    expect(statementText('select', refOf('view', 'public', 'v'), { kind: 'view', columns: [col('x', 'int')] },
      outline)).toBe('SELECT x\nFROM v;');
    expect(run('select', [])).toBe('SELECT *\nFROM t;');
  });
});

describe('placeholders', () => {
  test('are a name and a type in angle brackets, and take out what would end them', () => {
    expect(placeholder('id', 'int')).toBe('<id int>');
    expect(placeholder(null, 'integer')).toBe('<integer>');
    expect(placeholder('a>b<c', 'numeric(10,\n2)')).toBe('<a b c numeric(10, 2)>');
    expect(placeholder('x', '')).toBe('<x>');
  });

  test('are what no database reads: a statement not edited does not run', () => {
    const outline = CASES.postgresql.outline;
    ['insert', 'update', 'delete'].forEach((which) => {
      const text = form('postgresql', which);
      expect(text).toContain('<');
      // the tab splits it as one statement, and asks about none of it: it is a plain text
      expect(splitStatements(text, 'postgresql')).toHaveLength(1);
      expect(outline).toBeDefined();
    });
  });

  test('a statement the tab runs as it stands is one it can read: one unit each, ending in a semicolon', () => {
    ['mssql', 'mysql', 'postgresql', 'oracle', 'sqlite', 'generic'].forEach((dialect) => {
      ['select', 'insert', 'update', 'delete'].forEach((which) => {
        const text = form(dialect, which);
        expect(text.endsWith(';')).toBe(true);
        expect(toUnits({
          text, base: 0, baseLine: 1, scope: 'all', editorText: text,
        }, dialect)).toHaveLength(1);
      });
    });
  });

  test('the delete and the update carry a WHERE, so the question of a run asks about none of them', () => {
    ['mssql', 'mysql', 'postgresql', 'oracle', 'sqlite', 'generic'].forEach((dialect) => {
      ['update', 'delete'].forEach((which) => {
        const text = form(dialect, which);
        const units = toUnits({
          text, base: 0, baseLine: 1, scope: 'all', editorText: text,
        }, dialect);
        expect(dangers(units, dialect)).toEqual([]);
      });
    });
  });

  test('a block of Oracle stays one unit', () => {
    const text = form('oracle', 'call', 'procedure');
    expect(toUnits({
      text, base: 0, baseLine: 1, scope: 'all', editorText: text,
    }, 'oracle')).toHaveLength(1);
  });
});

describe('a table whose columns are not known', () => {
  test('gets an INSERT that cannot run as it stands', () => {
    // MySQL runs `INSERT INTO t () VALUES ()` and adds a row of defaults
    const outline = outlineOf({ dialect: 'mysql', schemas: null });
    const text = statementText('insert', refOf('table', null, 't'),
      { kind: 'table', columns: [], indexes: [], keys: [] }, outline);
    expect(text).toBe('INSERT INTO t (<columns>)\nVALUES (<values>);');
  });
});
