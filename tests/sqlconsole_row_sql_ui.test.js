/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { Message } from 'components';
import SqlConsole from '../src/app/container/sqlconsole';
import { Copy } from '../src/lib/event_tool';
import { mouseDownOn } from './resultgrid_fake';
import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import { setCalls } from '../src/lib/sqlconsole/catalog/store';
import { toUnits } from '../src/lib/sqlconsole/units';
import { catalogKeyFor } from '../src/app/container/sqlconsole/rowSql';
import {
  contentsOf, fakeCalls, flush, outlineOf, table,
} from './sqlconsole_catalog_fixtures';
import {
  clickText, dataSource, harness, mount, outcomeOf, press, runs, tab, text,
} from './sqlconsole_ui_fake';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(), { virtual: true });
jest.mock('../src/lib/middle', () => require('./sqlconsole_components_fake').middleMock());
jest.mock('../src/lib/sqlconsole/run', () => ({ startRun: jest.fn() }));
jest.mock('../src/lib/listener', () => ({ addDomResize: jest.fn(), removeDomResize: jest.fn() }));
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/components/splitter', () => require('./sqlconsole_components_fake').splitterMock());
jest.mock('../src/components/splitter/style/index.less', () => ({}));
jest.mock('react-virtualized-auto-sizer', () => ({ children }) => children({ width: 800, height: 400 }));
jest.mock('../src/components/resultgrid/style/index.less', () => ({}));
jest.mock('../src/components/gridview/style/index.less', () => ({}));
// the sort mark reads its text through the real FormatMessage, which wants a config
jest.mock('../src/components/formatmessage', () => ({
  __esModule: true,
  // eslint-disable-next-line global-require
  default: require('./sqlconsole_components_fake').componentsMock().FormatMessage,
}));
jest.mock('../src/app/container/sqlconsole/style/index.less', () => ({}));
jest.mock('../src/app/container/sqlconsole/catalog/style/index.less', () => ({}));
jest.mock('../src/lib/sqlconsole/catalog/target', () => require('./sqlconsole_catalog_fixtures').targetMock());
/* eslint-enable global-require */

harness();
// A JVM answers outside act, as React 16.8 cannot await one; that warning is the only one dropped
beforeAll(() => {
  const { error } = console;
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    /not wrapped in act/.test(`${args[0]}`) || error(...args);
  });
});
afterAll(() => console.error.mockRestore());

const FORMS = ['insert', 'insertNoAuto', 'insertNoKey', 'delete', 'deleteInsert', 'update', 'select', 'where'];
const FORM_NAMES = [
  'INSERT 語句（含主鍵）', 'INSERT 語句（不含自動產生的主鍵）', 'INSERT 語句（不含任何主鍵）',
  'DELETE 語句', 'DELETE & INSERT 語句', 'UPDATE 語句', 'SELECT 語句', 'WHERE 條件',
];
const ORDERS = table(null, 'orders');
const ITEMS = table(null, 'items');
const rowsOf = (no, columns, rows) => ({
  kind: 'rows', no, columns, rows, cut: null,
});
const COLUMNS = [
  {
    name: 'id', typeName: 'INT', jdbcType: 4, auto: true,
  },
  {
    name: 'note', typeName: 'VARCHAR', jdbcType: 12, auto: false,
  },
];
const column = (name, key) => ({
  name, type: 'int', nullable: true, key, comment: '',
});
const outline = outlineOf({ dialect: 'mysql', schemas: null, database: 'sales' });
const OWN = new Map([
  [ORDERS.id, [column('id', 'primary'), column('note', null)]],
  [ITEMS.id, [column('sku', 'primary'), column('qty', null)]],
]);
const catalogAnswer = () => ({
  outline,
  contents: new Map([[schemaKey(null), contentsOf([['table', [ORDERS, ITEMS]]], { columns: OWN })]]),
});
let fake;
// every details call asked so far, answered with the table's columns
const answerDetails = () => fake.log.details.forEach(call => call.resolve(call.arg.map(ref => ({
  status: 'ready',
  value: {
    kind: 'table', columns: OWN.get([ORDERS, ITEMS].find(t => t.ref.name === ref.name).id), indexes: [], keys: [],
  },
}))));

beforeEach(() => {
  fake = fakeCalls();
  setCalls(fake.calls);
  Copy.mockClear();
  Object.values(Message).forEach(f => f.mockClear());
});

const run = (script, items) => {
  const ace = mount();
  act(() => ace.type(script));
  press();
  act(() => runs[0].finish(outcomeOf(runs[0].plan, items)));
  return ace;
};
const grid = () => tab.container.querySelector('.chiner-resultgrid');
const openMenu = (element) => {
  act(() => Simulate.contextMenu(element, { clientX: 10, clientY: 10 }));
  return Array.from(tab.container.querySelectorAll('.fake-menu li'));
};
const numbers = () => Array.from(tab.container.querySelectorAll('.chiner-resultgrid-number'));
const click = (key) => {
  act(() => Simulate.click(tab.container.querySelector(`.fake-menu .${key}`)));
};
// a call is resolved outside of act, as a JVM does, then React catches up
const settle = async () => {
  await flush();
  act(() => {});
};
const answered = async () => {
  await settle();
  fake.log.outline[0].resolve(catalogAnswer());
  await settle();
  answerDetails();
  await settle();
};
const copied = () => Copy.mock.calls.map(call => call[0]);

describe('the items that copy rows as SQL', () => {
  test('follow the old items, on a row, on a cell and on the corner', () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a'], [2, 'b']])]]);
    const names = items => items.map(li => li.className);
    expect(names(openMenu(numbers()[0]))).toEqual(
      ['copyRow', 'copyAll', 'csv', 'xlsx', 'copyAsSql', ...FORMS]);
    // a cell of the other row: one inside the row picked by the first right click would keep it
    expect(names(openMenu(tab.container.querySelectorAll('.chiner-resultgrid-cell')[3]))).toEqual(
      ['copyCell', 'copyRow', 'copyAll', 'csv', 'xlsx', 'copyAsSql', ...FORMS]);
    const items = openMenu(tab.container.querySelector('.chiner-resultgrid-corner'));
    expect(names(items)).toEqual(['copyAll', 'csv', 'xlsx', 'copyAsSql', ...FORMS]);
  });

  test('U10: the eight are the children of 複製成 SQL, after the divider, named without SQL', () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a']])]]);
    openMenu(numbers()[0]);
    const own = Array.from(tab.container.querySelectorAll('.fake-menu > li'));
    const parent = own[own.length - 1];
    expect(parent.className).toBe('copyAsSql');
    expect(parent.firstChild.textContent).toBe('fa-files-o|複製成 SQL');
    expect(parent.style.borderTopStyle).toBe('solid');
    const children = Array.from(parent.querySelectorAll('ul > li'));
    expect(children.map(li => li.className)).toEqual(FORMS);
    expect(children.map(li => li.textContent.split('|')[1])).toEqual(FORM_NAMES);
    expect([parent, ...children].every(li => li.style.opacity === '')).toBe(true);
    expect(children.every(li => li.style.borderTopStyle === '')).toBe(true);
  });

  test('a row is copied as the SQL of its table, with the key the catalog knows', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a'], [2, 'it\'s']])]]);
    openMenu(numbers()[1]);
    click('deleteInsert');
    await answered();
    expect(copied()).toEqual(['DELETE FROM orders WHERE id = 2;\n'
      + 'INSERT INTO orders (id, note) VALUES (2, \'it\'\'s\');']);
    expect(Copy.mock.calls[0][1]).toBe('已複製 DELETE & INSERT 語句（1 列）');
    expect(Message.warring).not.toHaveBeenCalled();
  });

  test('after a sort and a moved column a row is still written from the result\'s own columns and its own record', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a'], [2, 'b'], [3, 'c']])]]);
    const marks = tab.container.querySelectorAll('.chiner-gridview-sort');
    act(() => Simulate.click(marks[0]));
    act(() => Simulate.click(marks[0]));
    const heads = () => Array.from(tab.container.querySelectorAll('.chiner-resultgrid-head-cell'));
    const transfer = { setData: jest.fn() };
    act(() => Simulate.dragStart(heads()[1], { dataTransfer: transfer }));
    act(() => Simulate.dragOver(heads()[0], { dataTransfer: transfer }));
    act(() => Simulate.drop(heads()[0], { dataTransfer: transfer }));
    expect(heads().map(h => h.querySelector('.chiner-resultgrid-head-name').textContent))
      .toEqual(['note', 'id']);
    // the first line is now the record with id 3
    openMenu(numbers()[0]);
    click('deleteInsert');
    await answered();
    expect(copied()).toEqual(['DELETE FROM orders WHERE id = 3;\n'
      + 'INSERT INTO orders (id, note) VALUES (3, \'c\');']);
  });

  test('the corner copies every row, and a cell its row', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a'], [2, 'b']])]]);
    openMenu(tab.container.querySelector('.chiner-resultgrid-corner'));
    click('where');
    await answered();
    expect(copied()).toEqual(['WHERE (id = 1)\n   OR (id = 2)']);
    expect(Copy.mock.calls[0][1]).toBe('已複製 WHERE 條件（2 列）');
    // a click on the cell makes it the selection, and what is selected is what the item copies
    mouseDownOn(tab.container.querySelectorAll('.chiner-resultgrid-cell')[3]);
    openMenu(tab.container.querySelectorAll('.chiner-resultgrid-cell')[3]);
    click('update');
    await settle();
    answerDetails();
    await settle();
    expect(copied()[1]).toBe('UPDATE orders SET note = \'b\' WHERE id = 2;');
  });

  test('three rows picked are three statements, in the order they are drawn', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd']])]]);
    // id descending: the lines are the records with id 4, 3, 2, 1
    const marks = tab.container.querySelectorAll('.chiner-gridview-sort');
    act(() => Simulate.click(marks[0]));
    act(() => Simulate.click(marks[0]));
    mouseDownOn(numbers()[1]);
    mouseDownOn(numbers()[3], { shiftKey: true });
    const items = openMenu(numbers()[2]);
    expect(items.map(li => li.className)).toContain('insert');
    click('insert');
    await answered();
    expect(copied()).toEqual([[
      'INSERT INTO orders (id, note) VALUES (3, \'c\');',
      'INSERT INTO orders (id, note) VALUES (2, \'b\');',
      'INSERT INTO orders (id, note) VALUES (1, \'a\');',
    ].join('\n')]);
    expect(Copy.mock.calls[0][1]).toBe('已複製 INSERT 語句（含主鍵）（3 列）');
  });

  test('two plain SELECTs of one SQL Server style batch are told apart', async () => {
    run('SELECT * FROM orders\n\nSELECT * FROM items', [[
      rowsOf(1, COLUMNS, [[1, 'a']]),
      rowsOf(2, [{
        name: 'sku', typeName: 'INT', jdbcType: 4, auto: false,
      }, {
        name: 'qty', typeName: 'INT', jdbcType: 4, auto: false,
      }], [[9, 3]]),
    ]]);
    expect(runs[0].plan.units).toHaveLength(1);
    clickText('.chiner-sqlconsole-panel-tab', '結果 2');
    openMenu(numbers()[0]);
    click('select');
    await answered();
    expect(copied()).toEqual(['SELECT * FROM items WHERE sku = 9;']);
  });

  test('a result that is not one table greys the items, explains, and copies nothing', async () => {
    run('SELECT * FROM orders o JOIN items i ON i.sku = o.id', [[rowsOf(1, COLUMNS, [[1, 'a']])]]);
    const items = openMenu(numbers()[0]);
    // U10: 複製成 SQL and its children
    expect(items.slice(-9).map(li => li.className)).toEqual(['copyAsSql', ...FORMS]);
    expect(items.slice(-9).every(li => li.style.opacity === '0.45')).toBe(true);
    click('delete');
    await settle();
    expect(Copy).not.toHaveBeenCalled();
    expect(Message.warring).toHaveBeenCalledWith({
      title: '這個結果不是來自單一資料表（例如 JOIN、子查詢、預存程序，或同一次執行裡混有其他語句），無法產生語句。',
    });
  });

  test('a run on another connection than the tab\'s now gets no catalog and says so', async () => {
    const other = {
      ...dataSource,
      profile: { default: { dbConn: 'c2' } },
      dbConn: [...dataSource.dbConn, {
        ...dataSource.dbConn[0], defKey: 'c2', defName: 'Other',
      }],
    };
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a']])]]);
    const asked = fake.log.outline.length;
    act(() => {
      tab.props = { ...tab.props, dataSource: other, getDataSource: () => other };
      ReactDOM.render(<SqlConsole {...tab.props}/>, tab.container);
    });
    const before = fake.log.outline.length;
    openMenu(numbers()[0]);
    click('where');
    await settle();
    expect(fake.log.outline.length).toBe(before);
    expect(before).toBeGreaterThanOrEqual(asked);
    expect(copied()).toEqual(['WHERE id = 1 AND note = \'a\'']);
    expect(Message.warring).toHaveBeenCalledWith({
      title: '這個結果沒有對應的資料庫樹可以查主鍵，語句與 WHERE 都用了結果的全部欄位，可能符合不只一列，也可能一列都不符合。',
    });
  });

  test('a table the catalog cannot read is said, and the row is written from the result', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a']])]]);
    openMenu(numbers()[0]);
    click('delete');
    await settle();
    fake.log.outline[0].reject({ code: 'CONNECT_FAILED', message: 'refused' });
    await settle();
    expect(copied()).toEqual(['DELETE FROM orders WHERE id = 1 AND note = \'a\';']);
    const titles = Message.warring.mock.calls.map(call => call[0].title);
    expect(titles).toHaveLength(1);
    expect(titles[0]).toContain('讀不到這張資料表的欄位與主鍵');
    expect(titles[0]).toContain('refused');
  });

  test('a table that is not in the catalog says so, and the notes of the writer follow', async () => {
    run('SELECT * FROM nowhere', [[rowsOf(1, [...COLUMNS, {
      name: 'doc', typeName: 'TEXT', jdbcType: 12, auto: false,
    }], [[1, 'a', { clipped: 'ab', length: 50 }]])]]);
    openMenu(numbers()[0]);
    click('insert');
    await answered();
    // U8: not in the catalog, so the catalog is read again once before the note
    expect(fake.log.outline).toHaveLength(2);
    fake.log.outline[1].resolve(catalogAnswer());
    await settle();
    expect(copied()).toEqual(['INSERT INTO nowhere (id, note, doc) VALUES (1, \'a\', <doc TEXT>);']);
    const titles = Message.warring.mock.calls.map(call => call[0].title);
    expect(titles[0]).toContain('資料庫樹裡沒有這張資料表');
    expect(titles[1]).toBe('有 1 個值太長、沒有完整讀回，已寫成 <欄位 型別>，執行前請自行補上。');
  });

  test('says an alias is left out, and a loose row for a form that has a WHERE', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, [COLUMNS[1], {
      name: 'total', typeName: 'INT', jdbcType: 4, auto: false,
    }], [['a', 5]])]]);
    openMenu(numbers()[0]);
    click('delete');
    await answered();
    expect(copied()).toEqual(['DELETE FROM orders WHERE note = \'a\';']);
    const titles = Message.warring.mock.calls.map(call => call[0].title);
    expect(titles).toEqual([
      '這張資料表沒有主鍵，或結果沒有包含全部的主鍵欄位：WHERE 用了全部欄位，可能符合不只一列，也可能一列都不符合（例如浮點數）。',
      'total 不是這張資料表的欄位（別名或計算結果），沒有寫進語句。',
    ]);
  });

  test('DELETE and INSERT of a row without the whole key, or without the whole row, copies nothing and says why', async () => {
    run('SELECT note FROM orders', [[rowsOf(1, [COLUMNS[1]], [['a']])]]);
    openMenu(numbers()[0]);
    click('deleteInsert');
    await answered();
    expect(Copy).not.toHaveBeenCalled();
    expect(Message.warring.mock.calls.map(call => call[0].title)).toEqual([
      '「DELETE & INSERT 語句」需要用完整的主鍵找到那一列：這張資料表沒有主鍵、結果沒有包含全部的主鍵欄位，'
        + '或讀不到主鍵。沒有主鍵時 DELETE 可能刪到別的列或一列都刪不到，所以不產生。請改用個別的 DELETE 與 INSERT。',
    ]);
  });

  test('DELETE and INSERT of a row that lacks a column names it, and an expression under a column\'s name lacks it', async () => {
    run('SELECT id, upper(note) AS note FROM orders', [[rowsOf(1, COLUMNS, [[1, 'A']])]]);
    openMenu(numbers()[0]);
    click('deleteInsert');
    await answered();
    expect(Copy).not.toHaveBeenCalled();
    expect(Message.warring.mock.calls.map(call => call[0].title)).toEqual([
      '「DELETE & INSERT 語句」需要完整的資料列：這個結果少了資料表的欄位 note，刪除後再新增會遺失這些欄位的內容，'
        + '所以不產生。請用 SELECT * 重新查詢。',
    ]);
  });

  test('D5: a result with no column of the table copies nothing in any form and says why once', async () => {
    run('SELECT id AS a, note AS b FROM orders', [[rowsOf(1, [
      { ...COLUMNS[0], name: 'a' }, { ...COLUMNS[1], name: 'b' },
    ], [[1, 'x']])]]);
    const said = [];
    for (let i = 0; i < FORMS.length; i += 1) {
      Message.warring.mockClear();
      openMenu(numbers()[0]);
      click(FORMS[i]);
      // eslint-disable-next-line no-await-in-loop
      await (i === 0 ? answered() : settle());
      said.push(Message.warring.mock.calls.map(call => call[0].title));
    }
    expect(Copy).not.toHaveBeenCalled();
    expect(said).toEqual(FORMS.map(() => [
      '這個結果沒有任何一欄對應到資料表的欄位（例如全部取了別名或是運算式），無法寫成 SQL。',
    ]));
  });

  test('M2: a run that changes the database names point into gets no catalog', async () => {
    run('USE archive;\nSELECT * FROM orders', [[], [rowsOf(1, COLUMNS, [[1, 'a']])]]);
    openMenu(numbers()[0]);
    click('where');
    await settle();
    expect(copied()).toEqual(['WHERE id = 1 AND note = \'a\'']);
    expect(Message.warring).toHaveBeenCalledWith({
      title: '這個結果沒有對應的資料庫樹可以查主鍵，語句與 WHERE 都用了結果的全部欄位，可能符合不只一列，也可能一列都不符合。',
    });
  });

  test('a second click while the first one waits starts no second copy', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [[1, 'a']])]]);
    openMenu(numbers()[0]);
    click('delete');
    openMenu(numbers()[0]);
    click('select');
    await answered();
    expect(copied()).toEqual(['DELETE FROM orders WHERE id = 1;']);
  });

  test('a result with no rows copies nothing from the corner', async () => {
    run('SELECT * FROM orders', [[rowsOf(1, COLUMNS, [])]]);
    openMenu(tab.container.querySelector('.chiner-resultgrid-corner'));
    click('insert');
    await settle();
    expect(Copy).not.toHaveBeenCalled();
    expect(text()).toContain('沒有資料列');
    expect(grid()).not.toBeNull();
  });
});

describe('M2: the catalog of a run that moves where names point', () => {
  const target = { key: 'cat', connKey: 'c1', database: 'sales' };
  const keyOf = (sql, dialect = 'postgresql') => catalogKeyFor({
    units: toUnits({ text: sql }, dialect), dialect, conn: { key: 'c1' }, database: 'sales',
  }, target);

  test('is none after USE, SET search_path, SET SCHEMA, SET CURRENT_SCHEMA or ALTER SESSION', () => {
    ['USE archive;\nSELECT * FROM t', 'SET search_path TO archive;\nSELECT * FROM t',
      'SET LOCAL search_path = archive;\nSELECT * FROM t', "SET SCHEMA 'archive';\nSELECT * FROM t",
      '/* moved */ SET CURRENT_SCHEMA archive;\nSELECT * FROM t', 'SET CURRENT SCHEMA archive;\nSELECT * FROM t',
      'ALTER SESSION SET CURRENT_SCHEMA = archive;\nSELECT * FROM t',
    ].forEach(sql => expect([sql, keyOf(sql)]).toEqual([sql, null]));
    expect(keyOf('USE archive\nGO\nSELECT * FROM t', 'mssql')).toBeNull();
  });

  test('is the tab\'s for any other run, and for those words in a string or a comment', () => {
    expect(keyOf('SET TIME ZONE \'UTC\';\nSELECT * FROM t')).toBe('cat');
    expect(keyOf("SELECT 'USE x' FROM t -- SET search_path\n")).toBe('cat');
  });
});
