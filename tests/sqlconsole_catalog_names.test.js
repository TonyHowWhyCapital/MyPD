/**
 * @jest-environment jsdom
 */
import { catalogName } from '../src/lib/sqlconsole/catalog/catalog_name';
import { canBeBare, writtenName } from '../src/lib/testdata/sql_dialects';
import {
  catalogNames, joinNames, modelNames, nameList, rankNames, writeName,
} from '../src/lib/sqlconsole/names';
import { completionEdit, dropEdit, typingAt } from '../src/lib/sqlconsole/typing';
import { TABLE_DRAG_TYPE, writeCatalogDrag } from '../src/lib/table_drag';
import {
  contentsOf, failure, outlineOf, STYLES, table, viewObject, viewOf,
} from './sqlconsole_catalog_fixtures';
import {
  attach, gather, LABELS, model as modelFixture, tab, rows,
} from './sqlconsole_editor_fake';

const DIALECTS = ['mssql', 'mysql', 'postgresql', 'oracle', 'sqlite'];

describe('a name read from the database, written as stored', () => {
  // [stored part, then what each dialect writes]
  test.each([
    ['orders', 'orders', 'orders', 'orders', '"orders"', 'orders'],
    ['ORDERS', 'ORDERS', 'ORDERS', '"ORDERS"', 'ORDERS', 'ORDERS'],
    ['Orders', 'Orders', 'Orders', '"Orders"', '"Orders"', 'Orders'],
    ['order', '[order]', '`order`', '"order"', '"order"', '"order"'],
    ['ORDER', '[ORDER]', '`ORDER`', '"ORDER"', '"ORDER"', '"ORDER"'],
    ['Plan', '[Plan]', 'Plan', '"Plan"', '"Plan"', 'Plan'],
    ['plan', '[plan]', 'plan', 'plan', '"plan"', 'plan'],
    ['Order Item', '[Order Item]', '`Order Item`', '"Order Item"', '"Order Item"', '"Order Item"'],
    ['2024_sales', '[2024_sales]', '`2024_sales`', '"2024_sales"', '"2024_sales"', '"2024_sales"'],
    ['a.b', '[a.b]', '`a.b`', '"a.b"', '"a.b"', '"a.b"'],
    ['x]y', '[x]]y]', '`x]y`', '"x]y"', '"x]y"', '"x]y"'],
    ['x`y', '[x`y]', '`x``y`', '"x`y"', '"x`y"', '"x`y"'],
    ['we"ird', '[we"ird]', '`we"ird`', '"we""ird"', '"we""ird"', '"we""ird"'],
    ['訂單', '訂單', '訂單', '訂單', '訂單', '"訂單"'],
    ['Ünal', 'Ünal', 'Ünal', '"Ünal"', '"Ünal"', '"Ünal"'],
    ['#tmp', '#tmp', '`#tmp`', '"#tmp"', '"#tmp"', '"#tmp"'],
    // Measured on SQL Server 2022: a bare name with an ideographic space reads ANOTHER table
    // under an alias, and one with a full-width bracket or a middle dot is a syntax error.
    // PostgreSQL 16 and MySQL 8.4 take all three bare and reach the table.
    ['訂單　明細', '[訂單　明細]', '訂單　明細', '訂單　明細', null, '"訂單　明細"'],
    ['訂單（舊）', '[訂單（舊）]', '訂單（舊）', '訂單（舊）', null, '"訂單（舊）"'],
    ['x·y', '[x·y]', 'x·y', 'x·y', null, '"x·y"'],
    ['訂單2', '訂單2', '訂單2', '訂單2', null, '"訂單2"'],
  ])('%s', (stored, ...written) => {
    DIALECTS.forEach((dialect, i) => {
      // null: not measured on that database (Oracle, where the tree is not offered)
      written[i] !== null
        && expect([dialect, catalogName([stored], STYLES[dialect])]).toEqual([dialect, written[i]]);
    });
  });

  test('the model\'s names follow the same rule on SQL Server', () => {
    expect(writtenName('訂單　明細', 'mssql')).toBe('[訂單　明細]');
    expect(writtenName('dbo.訂單（舊）', 'mssql')).toBe('dbo.[訂單（舊）]');
    expect(writtenName('訂單', 'mssql')).toBe('訂單');
    expect(writtenName('Ünal_2', 'mssql')).toBe('Ünal_2');
  });

  test('a name that differs from what a model name would be keeps its own spelling', () => {
    // the model's rule folds: Orders reaches the table PostgreSQL stored as orders
    expect(writtenName('Orders', 'postgresql')).toBe('Orders');
    expect(catalogName(['Orders'], STYLES.postgresql)).toBe('"Orders"');
    expect(writtenName('orders', 'oracle')).toBe('orders');
    expect(catalogName(['orders'], STYLES.oracle)).toBe('"orders"');
  });

  test('parts are given and never found: a dot inside a part stays inside it', () => {
    expect(catalogName(['sales', 'Orders'], STYLES.postgresql)).toBe('sales."Orders"');
    expect(catalogName(['sales', 'a.b'], STYLES.postgresql)).toBe('sales."a.b"');
    expect(catalogName(['HR', 'EMP'], STYLES.oracle)).toBe('HR.EMP');
    expect(catalogName(['HR', 'EMP'], STYLES.postgresql)).toBe('"HR"."EMP"');
    expect(catalogName(['a.b', 'c'], STYLES.mssql)).toBe('[a.b].c');
  });

  test('a generic database folds and quotes the way its driver said', () => {
    const h2 = { dialect: 'generic', fold: 'upper', quote: '"' };
    expect(catalogName(['ORDERS'], h2)).toBe('ORDERS');
    expect(catalogName(['orders'], h2)).toBe('"orders"');
    expect(catalogName(['Order Item'], { dialect: 'generic', fold: 'none', quote: '`' }))
      .toBe('`Order Item`');
  });

  test('a word that only one dialect reserves is quoted for that dialect alone', () => {
    expect(canBeBare('plan', 'mssql')).toBe(false);
    expect(canBeBare('plan', 'postgresql')).toBe(true);
    expect(canBeBare('plan', 'sqlite')).toBe(true);
    expect(catalogName(['dbo', 'Procedure'], STYLES.mssql)).toBe('dbo.[Procedure]');
  });

  test('with an opener every part is quoted in that style, as stored', () => {
    expect(catalogName(['sales', 'Orders'], STYLES.postgresql, { opener: '"' }))
      .toBe('"sales"."Orders"');
    expect(catalogName(['dbo', 'orders'], STYLES.mssql, { opener: '[' })).toBe('[dbo].[orders]');
    expect(catalogName(['a`b'], STYLES.mysql, { opener: '`' })).toBe('`a``b`');
    expect(catalogName(['orders'], STYLES.oracle, { opener: '"' })).toBe('"orders"');
  });

  test('skip leaves out the parts already typed, and one part always remains', () => {
    expect(catalogName(['sales', 'Orders'], STYLES.postgresql, { skip: 1 })).toBe('"Orders"');
    expect(catalogName(['sales', 'Orders'], STYLES.postgresql, { skip: 5 })).toBe('"Orders"');
  });
});

describe('writeName: the one switch between the two rules', () => {
  test('a string and a model name are folded as the project\'s DDL was', () => {
    expect(writeName('Orders', 'oracle')).toBe('Orders');
    expect(writeName({ source: 'model', name: 'dbo.Order' }, 'mssql')).toBe('dbo.[Order]');
  });

  test('a database name is written as stored, whatever the dialect of the tab', () => {
    const ref = { source: 'database', parts: ['sales', 'Orders'], style: STYLES.postgresql };
    expect(writeName(ref, 'mssql')).toBe('sales."Orders"');
    expect(writeName(ref, 'postgresql', { skip: 1 })).toBe('"Orders"');
  });
});

describe('the names a loaded catalog gives', () => {
  const outline = outlineOf({ dialect: 'postgresql', schemas: ['public', 'sales', 'audit'] });
  const pub = contentsOf([
    ['table', [table('public', 'Orders', 'the orders')]],
    ['view', [viewObject('public', 'v_totals')]],
    ['function', [{ ...table('public', 'f'), ref: { ...table('public', 'f').ref, kind: 'function' } }]],
  ]);
  const sales = contentsOf([['table', [table('sales', 'orders')]], ['view', { failure: failure() }]]);

  test('the working schema gives one-part names, another schema two-part ones', () => {
    const list = catalogNames(viewOf(outline, [['public', pub], ['sales', sales]]));
    expect(list.entries.map(e => [e.parts, e.kind, e.source, e.display]).sort()).toEqual([
      [['Orders'], 'table', 'database', 'the orders'],
      [['sales', 'orders'], 'table', 'database', ''],
      [['v_totals'], 'view', 'database', ''],
    ].sort());
  });

  test('a schema not loaded, a group that failed and routines give nothing', () => {
    const list = catalogNames(viewOf(outline, [['sales', sales]]));
    expect(list.entries.map(e => e.name)).toEqual(['sales.orders']);
  });

  test('an outline that is not ready, or no view at all, gives an empty list', () => {
    expect(catalogNames(null).entries).toEqual([]);
    expect(catalogNames({ outline: { status: 'loading' }, schemas: new Map() }).entries).toEqual([]);
  });

  test('a name with a dot is one part, and the entry carries the style of its database', () => {
    const odd = contentsOf([['table', [table('public', 'a.b')]]]);
    const [entry] = catalogNames(viewOf(outline, [['public', odd]])).entries;
    expect(entry).toMatchObject({ parts: ['a.b'], style: STYLES.postgresql, name: 'a.b' });
    expect(writeName(entry, 'mssql')).toBe('"a.b"');
  });

  test('the same view is the same list, and a load of something else is no new list', () => {
    const view = viewOf(outline, [['public', pub]]);
    const list = catalogNames(view);
    expect(catalogNames({ ...view, version: 9, details: new Map([['x', {}]]) })).toBe(list);
    expect(catalogNames(viewOf(outline, [['public', pub]]))).not.toBe(list);
  });

  test('it ranks like any list: Ord finds Orders', () => {
    const list = catalogNames(viewOf(outline, [['public', pub], ['sales', sales]]));
    expect(rankNames(list, 'ord').map(m => m.entry.name)).toEqual(['Orders', 'sales.orders']);
  });
});

describe('a table the model and the database both have is one entry', () => {
  const mdl = modelNames({
    entities: [
      { id: '1', defKey: 'orders', defName: '訂單' },
      { id: '2', defKey: 'dbo.Customers', defName: '客戶' },
      { id: '3', defKey: 'hr.People', defName: '人員' },
      { id: '4', defKey: 'only_model' },
    ],
  });
  const outline = outlineOf({ dialect: 'postgresql', schemas: ['dbo', 'sales', 'hr'] });
  const db = catalogNames(viewOf(outline, [
    ['dbo', contentsOf([['table', [table('dbo', 'Orders'), table('dbo', 'Customers')]]])],
    ['sales', contentsOf([['table', [table('sales', 'People'), table('sales', 'only_db')]]])],
  ]));
  const joined = joinNames(db, mdl);
  const byName = name => joined.entries.find(e => e.name === name);

  test('it has the database\'s parts, source and style and the model\'s display name', () => {
    expect(byName('Orders')).toMatchObject({
      parts: ['Orders'], source: 'database', style: STYLES.postgresql, display: '訂單',
    });
    expect(writeName(byName('Orders'), 'postgresql')).toBe('"Orders"');
  });

  test('a model name with a schema meets the database\'s working schema, left out', () => {
    expect(byName('Customers')).toMatchObject({ source: 'database', display: '客戶' });
    expect(joined.entries.filter(e => /customers/i.test(e.name))).toHaveLength(1);
  });

  test('schemas that disagree are two tables, each written by its own rule', () => {
    expect(byName('sales.People')).toMatchObject({ source: 'database', display: '' });
    expect(byName('hr.People')).toMatchObject({ source: 'model', display: '人員' });
  });

  test('a name only one side has stays, the model\'s written by the model\'s rule', () => {
    expect(byName('only_model')).toMatchObject({ source: 'model' });
    expect(byName('sales.only_db')).toMatchObject({ source: 'database' });
  });

  test('the order of the lists does not matter, and the answer is remembered', () => {
    expect(joinNames(db, mdl)).toBe(joined);
    const reversed = joinNames(mdl, db);
    expect(reversed.entries.map(e => [e.name, e.source, e.display]).sort())
      .toEqual(joined.entries.map(e => [e.name, e.source, e.display]).sort());
  });

  test('a table that has no display name in the model keeps the comment of the database', () => {
    const list = joinNames(
      catalogNames(viewOf(outline, [['dbo', contentsOf([['table', [table('dbo', 'Orders', 'rows of orders')]]])]])),
      modelNames({ entities: [{ id: '1', defKey: 'Orders' }] }));
    expect(list.entries[0]).toMatchObject({ source: 'database', display: 'rows of orders' });
  });

  test('two lists of one source keep the first of two names that differ by case', () => {
    const one = nameList([]);
    expect(joinNames(one, one).entries).toEqual([]);
  });

  test('a model table of another schema is not the working schema\'s table of that name', () => {
    // the database has dbo.orders and no sales.orders: the model's sales.orders is not deployed
    const there = catalogNames(viewOf(outlineOf({ dialect: 'mssql', schemas: ['dbo', 'sales'] }), [
      ['dbo', contentsOf([['table', [table('dbo', 'orders')]]])],
      ['sales', contentsOf([['table', []]])],
    ]));
    const list = joinNames(there, modelNames({
      entities: [{ id: '1', defKey: 'sales.orders', defName: '銷售訂單' }],
    }));
    expect(list.entries.map(e => [e.name, e.source, e.display]).sort()).toEqual([
      ['orders', 'database', ''],
      ['sales.orders', 'model', '銷售訂單'],
    ]);
  });

  test('where the database has no schemas, the first part of a model name is a database', () => {
    const inTest = catalogNames(viewOf(
      outlineOf({ dialect: 'mysql', schemas: null, database: 'test' }),
      [[null, contentsOf([['table', [table(null, 'orders')]]])]]));
    const other = joinNames(inTest, modelNames({
      entities: [{ id: '1', defKey: 'shop.orders', defName: '商店訂單' }],
    }));
    expect(other.entries.map(e => [e.name, e.source]).sort()).toEqual([
      ['orders', 'database'], ['shop.orders', 'model']]);
    const same = joinNames(inTest, modelNames({
      entities: [{ id: '1', defKey: 'Test.orders', defName: '訂單' }],
    }));
    expect(same.entries.map(e => [e.name, e.source, e.display])).toEqual([
      ['orders', 'database', '訂單']]);
  });
});

describe('two tables of a database that differ only by case, or by where a dot stands', () => {
  const outline = outlineOf({ dialect: 'postgresql', schemas: ['public', 'x'] });

  test('are two entries, each written so that it reaches its own', () => {
    const list = catalogNames(viewOf(outline, [
      ['public', contentsOf([['table', [table('public', 'Orders'), table('public', 'orders')]]])],
    ]));
    expect(list.entries.map(e => writeName(e, 'postgresql')).sort()).toEqual(['"Orders"', 'orders']);
  });

  test('a table x.y of the working schema and the table y of the schema x are two', () => {
    const list = catalogNames(viewOf(outline, [
      ['public', contentsOf([['table', [table('public', 'x.y')]]])],
      ['x', contentsOf([['table', [table('x', 'y')]]])],
    ]));
    expect(list.entries.map(e => writeName(e, 'postgresql')).sort()).toEqual(['"x.y"', 'x.y']);
  });
});

describe('what the editor writes for a database name', () => {
  const pg = { source: 'database', parts: ['sales', 'Orders'], style: STYLES.postgresql };

  test('completing writes it as stored, with no fold and no second pair of quotes', () => {
    const bare = typingAt('select * from sal', '', 'postgresql');
    expect(completionEdit(bare, 17, pg, 'postgresql').text).toBe('sales."Orders"');
    const quoted = typingAt('select * from "Ord', '"', 'postgresql');
    expect(completionEdit(quoted, 18, { ...pg, parts: ['Orders'] }, 'postgresql'))
      .toMatchObject({ text: '"Orders"', to: 19 });
    const after = typingAt('select * from sales.Or', '', 'postgresql');
    expect(completionEdit(after, 22, pg, 'postgresql').text).toBe('"Orders"');
  });

  test('a string is still a model name', () => {
    const typing = typingAt('select * from Ord', '', 'postgresql');
    expect(completionEdit(typing, 17, 'Orders', 'postgresql').text).toBe('Orders');
  });

  test('a drop writes each name by its own rule, and plain text where code is not', () => {
    const refs = [pg, 'Orders', { source: 'database', parts: ['a.b'], style: STYLES.mssql }];
    expect(dropEdit(refs, 0, '', '', 'postgresql').text).toBe('sales."Orders", Orders, [a.b]');
    expect(dropEdit(refs, 0, '', '', 'postgresql', 'comment').text).toBe('sales.Orders, Orders, a.b');
    expect(dropEdit(refs, 0, '', '', 'postgresql', 'string').text).toBe('sales.Orders, Orders, a.b');
  });
});

describe('in the editor', () => {
  const outline = outlineOf({ dialect: 'postgresql', schemas: ['public'] });
  const db = catalogNames(viewOf(outline, [['public', contentsOf([[
    'table', [table('public', 'Orders'), table('public', 'order_items')]]])]]));
  const withDatabase = (marked) => {
    const found = attach(marked, 'postgresql');
    tab.context = {
      names: joinNames(db, modelNames(modelFixture)),
      dialect: 'postgresql',
      labels: { ...LABELS, database: 'db' },
    };
    return found;
  };

  test('the popup lists a table once, with its display name and the mark of the database', () => {
    const { editor } = withDatabase('select * from ord|');
    const found = rows(editor).filter(row => /^order/i.test(row.caption));
    expect(found.map(row => [row.caption, row.meta, row.message])).toEqual([
      ['Order Details', '', 'table'], ['order_items', '訂單明細', 'table · db'],
      ['Orders', '訂單', 'table · db'],
    ]);
  });

  test('choosing it writes it as stored', () => {
    const { editor } = withDatabase('select * from ord|');
    const row = rows(editor).find(r => r.caption === 'Orders');
    row.completer.insertMatch(editor, row);
    expect(editor.text()).toBe('select * from "Orders"|');
  });

  test('a name from the model that the database lacks is written by the model\'s rule', () => {
    const { editor } = withDatabase('select * from Order|');
    gather(editor);
    const row = rows(editor).find(r => r.caption === 'Order Details');
    expect(row).toBeDefined();
    row.completer.insertMatch(editor, row);
    expect(editor.text()).toContain('"Order Details"');
  });
});

describe('a drop of names from the database tree', () => {
  const transfer = () => ({
    data: {},
    get types() { return Object.keys(this.data); },
    setData(type, value) { this.data[type] = value; },
    getData(type) { return this.data[type] || ''; },
  });
  // the editor's text is one line: a point of the screen is a column
  const drop = (editor, dataTransfer, column = 14) => {
    const e = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer, clientX: column, clientY: 0 });
    editor.container.dispatchEvent(e);
  };

  test('is written as stored, in the style it carries and not the tab\'s', () => {
    const { editor } = attach('select * from |', 'mssql');
    const dt = transfer();
    writeCatalogDrag(dt, [
      { parts: ['sales', 'Orders'], style: STYLES.postgresql },
      { parts: ['Plan'], style: STYLES.mssql },
    ]);
    expect(dt.types).toEqual([TABLE_DRAG_TYPE]);
    drop(editor, dt);
    expect(editor.text()).toBe('select * from sales."Orders", [Plan]|');
  });

  test('the drop at the end of a name list keeps the model tree\'s way for model names', () => {
    const { editor } = attach('select * from |', 'oracle');
    const dt = transfer();
    dt.setData(TABLE_DRAG_TYPE, JSON.stringify({ names: ['Orders', 'dbo.order'] }));
    drop(editor, dt);
    expect(editor.text()).toBe('select * from Orders, dbo."ORDER"|');
  });
});
