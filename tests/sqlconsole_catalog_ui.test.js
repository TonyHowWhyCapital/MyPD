/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import {
  FormatMessage, Message, __editors as editors, openModal,
} from 'components';
import SqlConsole from '../src/app/container/sqlconsole';
import { Copy } from '../src/lib/event_tool';
import { getUiState, setUiState } from '../src/lib/middle';
import { readTableDrag } from '../src/lib/table_drag';
import { startRun } from '../src/lib/sqlconsole/run';
import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import { setCalls } from '../src/lib/sqlconsole/catalog/store';
import { openDrafts } from '../src/lib/sqlconsole/drafts';
import {
  PASSWORD, dataSource, harness, mount, outcomeOf, press, runs, tab, unmount,
} from './sqlconsole_ui_fake';
import { splitters } from './sqlconsole_components_fake';
import {
  contentsOf, failure, fakeCalls, flush, objectOf, outlineOf, table, viewObject,
} from './sqlconsole_catalog_fixtures';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(),
  { virtual: true });
jest.mock('../src/lib/middle', () => require('./sqlconsole_components_fake').middleMock());
jest.mock('../src/lib/sqlconsole/run', () => ({ startRun: jest.fn() }));
// the sizes the tab's boxes have; a test changes them and calls what the tab asked to be told
const mockSizes = { body: { width: 1000, height: 600 }, tree: { width: 240, height: 440 } };
const mockResizers = {};
jest.mock('../src/lib/listener', () => ({
  addDomResize: jest.fn((dom, id, callback) => {
    mockResizers[id] = callback;
    const rect = id.startsWith('sqlconsole-sidebar-') ? mockSizes.body : mockSizes.tree;
    callback(rect);
  }),
  removeDomResize: jest.fn((dom, id) => { delete mockResizers[id]; }),
}));
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/components/splitter', () => require('./sqlconsole_components_fake').splitterMock());
jest.mock('../src/components/splitter/style/index.less', () => ({}));
jest.mock('../src/components/resultgrid',
  () => require('./sqlconsole_components_fake').gridMock());
jest.mock('../src/app/container/sqlconsole/style/index.less', () => ({}));
jest.mock('../src/app/container/sqlconsole/catalog/style/index.less', () => ({}));
jest.mock('../src/lib/sqlconsole/catalog/target',
  () => require('./sqlconsole_catalog_fixtures').targetMock());
// the list of the tree, counting how often it is drawn
global.mockListRenders = 0;
jest.mock('react-window', () => {
  const real = jest.requireActual('react-window');
  const R = require('react');
  const Counted = R.forwardRef((props, ref) => {
    global.mockListRenders += 1;
    return R.createElement(real.FixedSizeList, { ...props, ref });
  });
  return { ...real, FixedSizeList: Counted };
});
/* eslint-enable global-require */

harness();

// A JVM answers outside act, as React 16.8 cannot await one; that warning is the only one dropped
const { error } = console;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    /not wrapped in act/.test(`${args[0]}`) || error(...args);
  });
});
afterAll(() => console.error.mockRestore());


let fake;
beforeEach(() => {
  fake = fakeCalls();
  setCalls(fake.calls);
  getUiState.mockImplementation((key, fallback) => fallback);
  setUiState.mockClear();
  Object.assign(mockSizes, {
    body: { width: 1000, height: 600 }, tree: { width: 240, height: 440 },
  });
  global.mockListRenders = 0;
  Copy.mockClear();
  Message.warring.mockClear();
});

const outline = outlineOf({ dialect: 'mysql', schemas: null, database: 'sales' });
const orders = table(null, 'orders', 'rows of orders');
const items = table(null, 'order_items');
const answer = (more = {}, names = [orders, items]) => ({
  outline,
  contents: new Map([[schemaKey(null), contentsOf([
    ['table', names],
    ['view', [viewObject(null, 'v_totals')]],
  ], more)]]),
});
const columns = [
  {
    name: 'id', type: 'int', nullable: false, key: 'primary', comment: '',
  },
  {
    name: 'note', type: 'varchar(40)', nullable: true, key: null, comment: '',
  },
];

const settle = async () => {
  await flush();
  act(() => {});
};
// resolves a call outside of act, as a JVM does, then lets React catch up
const answerWith = async (log, index, value) => {
  log[index].resolve(value);
  await settle();
};
const rowsOf = () => Array.from(tab.container.querySelectorAll('.chiner-sqlconsole-catalog-row'));
const labels = () => rowsOf().map(r => r.textContent);
const rowOf = label => rowsOf().find(r => r.textContent.startsWith(label));
const dbl = row => act(() => { Simulate.doubleClick(row); });
// the caret opens or closes a row whatever a double click does with it
const caret = row => act(() => {
  Simulate.click(row.querySelector('.chiner-sqlconsole-catalog-caret'));
});
const sidebar = () => tab.container.querySelector('.chiner-sqlconsole-catalog');
const linkOf = text => Array.from(tab.container.querySelectorAll('.chiner-sqlconsole-catalog-note-link'))
  .find(a => a.textContent === text);

const loaded = async (more, names) => {
  const ace = mount();
  await settle();
  await answerWith(fake.log.outline, 0, answer(more, names));
  return ace;
};

describe('the tree appears for the tab\'s target', () => {
  test('one loading row first, one call for the outline of that target, whoever renders', async () => {
    mount();
    await settle();
    expect(labels()).toEqual(['Main', '正在讀取…取消']);
    expect(fake.log.outline).toHaveLength(1);
    expect(fake.log.outline[0].target.key).toBe('cat:c1:');
    expect(fake.log.outline[0].arg).toBeNull();
    expect(fake.log.outline[0].shell.getDataSource()).toBe(dataSource);
    act(() => {});
    expect(fake.log.outline).toHaveLength(1);
  });

  test('then the working schema\'s tables, open, and the other groups with their counts', async () => {
    await loaded();
    expect(labels()).toEqual(['sales', '資料表2', 'ordersrows of orders', 'order_items', '檢視表1']);
    expect(rowOf('資料表').className).toContain('-row-group');
    expect(rowOf('orders').getAttribute('style')).toContain('padding-left');
  });

  test('a group opens and closes by a double click, and the open nodes are what the user left', async () => {
    await loaded();
    dbl(rowOf('檢視表'));
    expect(labels()).toContain('v_totals');
    dbl(rowOf('資料表'));
    expect(labels()).not.toContain('order_items');
    dbl(rowOf('資料表'));
    expect(labels()).toContain('order_items');
    expect(labels()).toContain('v_totals');
  });

  test('typing in the editor draws neither the sidebar nor its tree again', async () => {
    const spy = jest.spyOn(FormatMessage, 'string');
    // the placeholder of the search box is read once for each render of the sidebar's body
    const sidebarRenders = () => spy.mock.calls
      .filter(([text]) => text.id === 'sqlConsole.catalog.search').length;
    const ace = await loaded();
    const [list, body] = [global.mockListRenders, sidebarRenders()];
    expect(list).toBeGreaterThan(0);
    expect(body).toBeGreaterThan(0);
    ['S', 'SE', 'SEL', 'SELECT'].forEach(typed => act(() => ace.type(typed)));
    expect(global.mockListRenders).toBe(list);
    expect(sidebarRenders()).toBe(body);
    expect(rowsOf().length).toBeGreaterThan(0);
    spy.mockRestore();
  });

  test('the tree has the room of its box, and draws the rows in view only', async () => {
    mockSizes.tree = { width: 240, height: 66 };
    await loaded({}, Array.from({ length: 500 }, (v, i) => table(null, `t${i}`)));
    expect(rowsOf().length).toBeLessThan(15);
    expect(labels()[0]).toBe('sales');
  });
});

describe('opening a table', () => {
  test('shows its columns at once when the outline carried them, and asks for nothing', async () => {
    await loaded({ columns: new Map([[orders.id, columns]]) });
    caret(rowOf('orders'));
    expect(labels()).toContain('欄位');
    expect(rowOf('id').textContent).toBe('idint不可為空');
    expect(fake.log.details).toHaveLength(0);
  });

  test('after a note row when it did not, and the answer replaces the note', async () => {
    await loaded();
    caret(rowOf('orders'));
    await settle();
    expect(labels()).toContain('正在讀取…取消');
    expect(fake.log.details).toHaveLength(1);
    expect(fake.log.details[0].arg).toEqual([orders.ref]);
    await answerWith(fake.log.details, 0, [{
      status: 'ready', value: { kind: 'table', columns, indexes: [], keys: [] },
    }]);
    expect(labels()).not.toContain('正在讀取…取消');
    expect(rowOf('id').textContent).toBe('idint不可為空');
    expect(rowOf('note').textContent).toBe('notevarchar(40)');
  });

  test('its indexes and keys load when their folder opens, and not before', async () => {
    await loaded({ columns: new Map([[orders.id, columns]]) });
    caret(rowOf('orders'));
    await settle();
    expect(fake.log.details).toHaveLength(0);
    dbl(rowOf('索引'));
    await settle();
    expect(fake.log.details).toHaveLength(1);
    await answerWith(fake.log.details, 0, [{
      status: 'ready',
      value: {
        kind: 'table', columns, indexes: [{ name: 'ix_note', unique: true, columns: ['note'] }], keys: [],
      },
    }]);
    expect(rowOf('ix_note').textContent).toBe('ix_notenote唯一');
  });

  test('a failure says why and its Retry asks again', async () => {
    await loaded();
    caret(rowOf('orders'));
    await settle();
    fake.log.details[0].reject(failure('IO', 'tool broke'));
    await settle();
    expect(labels()).toContain('讀取失敗：tool broke重試');
    act(() => { linkOf('重試').click(); });
    await settle();
    expect(fake.log.details).toHaveLength(2);
  });
});

describe('the search', () => {
  const search = () => tab.container.querySelector('.chiner-sqlconsole-catalog-search input');
  const type = value => act(() => { Simulate.change(search(), { target: { value } }); });

  test('filters the loaded objects as typed, with hits of all, and clearing it gives the tree back', async () => {
    await loaded();
    const before = labels();
    type('ITEM');
    expect(labels()).toEqual(['sales', '資料表1/2', 'order_items']);
    type('');
    expect(labels()).toEqual(before);
  });

  test('as a person types: a real input event, which React hands over and takes back', async () => {
    await loaded();
    const input = search();
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    act(() => {
      setValue.call(input, 'ord');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(sidebar().textContent).not.toContain('資料庫樹出了問題');
    expect(labels()).toEqual(['sales', '資料表2/2', 'ordersrows of orders', 'order_items']);
  });

  test('Escape clears it', async () => {
    await loaded();
    type('zzz');
    expect(labels()).toEqual(['sales']);
    act(() => { Simulate.keyDown(search(), { key: 'Escape' }); });
    expect(search().value).toBe('');
    expect(labels()).toContain('ordersrows of orders');
  });

  test('and so does the key "/" in the tree, which goes to it', async () => {
    await loaded();
    const focus = jest.spyOn(search(), 'focus');
    const box = tab.container.querySelector('.chiner-sqlconsole-catalog-tree');
    act(() => { Simulate.keyDown(box, { key: '/' }); });
    expect(focus).toHaveBeenCalled();
  });

  test('the highlighted part of a name is the part found', async () => {
    await loaded();
    type('der_i');
    expect(rowOf('order_items').querySelector('b').textContent).toBe('der_i');
  });
});

describe('the keys of the tree', () => {
  const box = () => tab.container.querySelector('.chiner-sqlconsole-catalog-tree');
  const key = name => act(() => { Simulate.keyDown(box(), { key: name }); });

  test('move the selection, open and close, and Enter does what a double click does', async () => {
    await loaded();
    key('Home');
    expect(rowOf('sales').className).toContain('selected');
    key('ArrowDown');
    key('ArrowDown');
    expect(rowOf('orders').className).toContain('selected');
    key('ArrowRight');
    expect(labels()).toContain('欄位');
    key('ArrowLeft');
    expect(labels()).not.toContain('欄位');
    key('ArrowLeft');
    expect(rowOf('資料表').className).toContain('selected');
    key('Enter');
    expect(labels()).not.toContain('ordersrows of orders');
    key('End');
    expect(rowOf('檢視表').className).toContain('selected');
  });
});

describe('when it cannot be read', () => {
  test('the tree says why, Retry reads again, and the editor works', async () => {
    const ace = mount();
    await settle();
    fake.log.outline[0].reject(failure('LOGIN', 'wrong password'));
    await settle();
    expect(labels()).toEqual(['Main', '讀取失敗：wrong password重試']);
    act(() => ace.type('SELECT 1'));
    expect(ace.getValue()).toBe('SELECT 1');
    act(() => { linkOf('重試').click(); });
    await settle();
    expect(fake.log.outline).toHaveLength(2);
    expect(labels()).toEqual(['Main', '正在讀取…取消']);
    await answerWith(fake.log.outline, 1, answer());
    expect(labels()).toContain('ordersrows of orders');
  });

  test('a call that cannot even start is that same state, with its message', async () => {
    setCalls({
      ...fake.calls,
      outlineCall: () => { throw new Error('not implemented'); },
    });
    mount();
    await settle();
    expect(labels()).toEqual(['Main', '讀取失敗：not implemented重試']);
  });

  test('Cancel stops the call and leaves a cancelled row with its Retry', async () => {
    mount();
    await settle();
    act(() => { linkOf('取消').click(); });
    await settle();
    expect(fake.log.outline[0].cancel).toHaveBeenCalled();
    expect(labels()).toEqual(['Main', '已取消重試']);
  });
});

describe('a refresh', () => {
  const refreshIcon = () => tab.container.querySelector('.chiner-sqlconsole-catalog-head .fa-refresh');

  test('reads behind the tree that is shown and then swaps it', async () => {
    await loaded();
    act(() => { refreshIcon().click(); });
    await settle();
    expect(fake.log.outline).toHaveLength(2);
    expect(labels()).toContain('ordersrows of orders');
    expect(tab.container.querySelector('.chiner-sqlconsole-catalog-refreshing')).not.toBeNull();
    await answerWith(fake.log.outline, 1, answer({}, [table(null, 'brand_new')]));
    expect(labels()).toContain('brand_new');
    expect(labels()).not.toContain('ordersrows of orders');
    expect(tab.container.querySelector('.chiner-sqlconsole-catalog-refreshing')).toBeNull();
  });

  test('keeps what was open, and asks again for what is open', async () => {
    await loaded();
    caret(rowOf('orders'));
    await settle();
    await answerWith(fake.log.details, 0, [{
      status: 'ready', value: { kind: 'table', columns, indexes: [], keys: [] },
    }]);
    act(() => { refreshIcon().click(); });
    await settle();
    await answerWith(fake.log.outline, 1, answer());
    expect(fake.log.details).toHaveLength(2);
    expect(labels()).toContain('欄位');
  });
});

describe('after a run that changed objects', () => {
  const finishRun = async (sql, result, index = 0) => {
    const ace = editors[0];
    act(() => ace.type(sql));
    act(() => { ace.state.commands.sqlConsoleRun.exec(); });
    act(() => runs[index].finish(outcomeOf(runs[index].plan, [result])));
    await settle();
  };

  test('the tree refreshes itself, and not after a statement that failed or only read', async () => {
    await loaded();
    await finishRun('CREATE TABLE t (a int)', [{ kind: 'error', code: 'SQL_ERROR', message: 'exists' }]);
    expect(fake.log.outline).toHaveLength(1);
    await finishRun('SELECT 1', [{ kind: 'count', count: 1 }], 1);
    expect(fake.log.outline).toHaveLength(1);
    await finishRun('CREATE TABLE t (a int)', [{ kind: 'count', count: 0 }], 2);
    expect(fake.log.outline).toHaveLength(2);
    await answerWith(fake.log.outline, 1, answer({}, [table(null, 't')]));
    expect(labels()).toContain('t');
  });

  test('a tab that is not in front waits to be shown', async () => {
    mount({ activeKey: 'other' });
    await settle();
    expect(fake.log.outline).toHaveLength(0);
    act(() => {
      ReactDOM.render(<SqlConsole {...tab.props} activeKey='tab'/>, tab.container);
    });
    await settle();
    expect(fake.log.outline).toHaveLength(1);
  });
});

describe('the place of the sidebar', () => {
  test('is 240 px at first, a rail when folded, and what the user chose is kept', async () => {
    mount();
    await settle();
    expect(sidebar().style.width).toBe('240px');
    act(() => { tab.container.querySelector('.fa-angle-double-left').click(); });
    expect(setUiState).toHaveBeenLastCalledWith('sqlConsole.sidebar', { folded: true });
    expect(sidebar().className).toContain('-rail');
    expect(tab.container.querySelector('.fake-bar-x')).toBeNull();
    act(() => { tab.container.querySelector('.fa-angle-double-right').click(); });
    expect(setUiState).toHaveBeenLastCalledWith('sqlConsole.sidebar', { folded: false });
    expect(sidebar().className).not.toContain('-rail');
  });

  test('a width that was dragged is kept, and a double click on the bar drops only the width', async () => {
    mount();
    await settle();
    act(() => splitters.x.onSize(300));
    expect(setUiState).toHaveBeenLastCalledWith('sqlConsole.sidebar', { width: 300 });
    act(() => tab.container.querySelector('.fa-angle-double-left').click());
    act(() => tab.container.querySelector('.fa-angle-double-right').click());
    expect(sidebar().style.width).toBe('300px');
    act(() => splitters.x.onSize(null));
    expect(setUiState).toHaveBeenLastCalledWith('sqlConsole.sidebar', { folded: false });
    expect(sidebar().style.width).toBe('240px');
  });

  test('the bar of the editor leaves the sidebar alone', async () => {
    mount();
    await settle();
    setUiState.mockClear();
    act(() => splitters.y.onSize(null));
    expect(setUiState).toHaveBeenCalledTimes(1);
    expect(setUiState.mock.calls[0][0]).toBe('sqlConsole.layout');
  });

  test('what was stored is read when the tab opens, a folded sidebar starts no call', async () => {
    getUiState.mockImplementation((key, fallback) => (key === 'sqlConsole.sidebar'
      ? { width: 200, folded: true } : fallback));
    mount();
    await settle();
    expect(sidebar().className).toContain('-rail');
    expect(fake.log.outline).toHaveLength(0);
    act(() => { tab.container.querySelector('.fa-angle-double-right').click(); });
    await settle();
    expect(sidebar().style.width).toBe('200px');
    expect(fake.log.outline).toHaveLength(1);
  });

  test('a body too narrow for it draws a rail without writing that it is folded, and gives it back', async () => {
    mount();
    await settle();
    act(() => mockResizers['sqlconsole-sidebar-tab']({ width: 480, height: 600 }));
    expect(sidebar().className).toContain('-rail');
    expect(setUiState).not.toHaveBeenCalled();
    act(() => mockResizers['sqlconsole-sidebar-tab']({ width: 900, height: 600 }));
    expect(sidebar().className).not.toContain('-rail');
  });

  test('the stored width is cut to leave the editor its room, whenever the body changes', async () => {
    getUiState.mockImplementation((key, fallback) => (key === 'sqlConsole.sidebar'
      ? { width: 500 } : fallback));
    mount();
    await settle();
    expect(sidebar().style.width).toBe('500px');
    act(() => mockResizers['sqlconsole-sidebar-tab']({ width: 700, height: 600 }));
    expect(sidebar().style.width).toBe('380px');
    expect(splitters.x).toMatchObject({ min: 160, keep: 320 });
  });

  test('a tab that was hidden has no width yet: the wish is drawn, and the list measures itself when shown', async () => {
    mockSizes.body = { width: 0, height: 0 };
    mockSizes.tree = { width: 0, height: 0 };
    await loaded();
    expect(sidebar().style.width).toBe('240px');
    expect(rowsOf()).toHaveLength(0);
    const tree = Object.keys(mockResizers).find(id => id.startsWith('sqlconsole-catalog-tree-'));
    act(() => mockResizers[tree]({ width: 240, height: 440 }));
    expect(labels()).toContain('ordersrows of orders');
  });
});

describe('what survives', () => {
  test('a project refresh remounts the tab and finds the tree as it was, with no new call', async () => {
    await loaded();
    dbl(rowOf('檢視表'));
    const query = tab.container.querySelector('.chiner-sqlconsole-catalog-search input');
    act(() => { Simulate.change(query, { target: { value: 'v_' } }); });
    const shownBefore = labels();
    const { props } = tab;
    unmount();
    act(() => {
      ReactDOM.render(<SqlConsole {...props}/>, tab.container);
    });
    await settle();
    expect(labels()).toEqual(shownBefore);
    expect(tab.container.querySelector('.chiner-sqlconsole-catalog-search input').value).toBe('v_');
    expect(fake.log.outline).toHaveLength(1);
  });

  test('another tab on the same database shares the load and has its own open nodes', async () => {
    await loaded();
    const first = tab.container;
    const second = document.createElement('div');
    document.body.appendChild(second);
    act(() => {
      ReactDOM.render(<SqlConsole {...tab.props} draftId='2' tabKey='second' activeKey='second'/>, second);
    });
    await settle();
    expect(fake.log.outline).toHaveLength(1);
    expect(second.textContent).toContain('order_items');
    dbl(Array.from(second.querySelectorAll('.chiner-sqlconsole-catalog-row')).find(r => r.textContent === '資料表2'));
    expect(second.textContent).not.toContain('order_items');
    expect(first.textContent).toContain('order_items');
    ReactDOM.unmountComponentAtNode(second);
    second.remove();
  });

  test('another connection or database is another tree, and going back is not another load', async () => {
    const two = {
      ...dataSource,
      dbConn: [...dataSource.dbConn, {
        ...dataSource.dbConn[0],
        defKey: 'c2',
        defName: 'Other',
        properties: { ...dataSource.dbConn[0].properties, url: 'jdbc:mysql://db.example:3306/hr' },
      }],
    };
    mount({ dataSource: two, getDataSource: () => two });
    await settle();
    await answerWith(fake.log.outline, 0, answer());
    const pick = value => act(() => {
      Simulate.change(tab.container.querySelectorAll('select')[0], { target: { value } });
    });
    pick('c2');
    await settle();
    expect(fake.log.outline).toHaveLength(2);
    expect(fake.log.outline[1].target.key).toBe('cat:c2:');
    expect(labels()).toEqual(['Other', '正在讀取…取消']);
    pick('c1');
    await settle();
    expect(fake.log.outline).toHaveLength(2);
    expect(labels()).toContain('ordersrows of orders');
  });

  test('a connection that is not complete has no tree, and says to choose one', async () => {
    const incomplete = { dbConn: [{ ...dataSource.dbConn[0], properties: { url: '' } }] };
    mount({ dataSource: incomplete, getDataSource: () => incomplete });
    await settle();
    expect(sidebar().textContent).toContain('選好資料庫連線後');
    expect(fake.log.outline).toHaveLength(0);
  });
});

describe('database names while typing', () => {
  const rowsOfPopup = (ace, typed) => {
    act(() => ace.type(typed));
    const found = [];
    ace.completers[0].getCompletions(ace, ace.session, ace.getCursorPosition(), '', (e, rows) => {
      found.push(...rows);
    });
    return found;
  };

  test('are offered once the outline is in, once for each table, marked as the database\'s', async () => {
    const ace = await loaded();
    const found = rowsOfPopup(ace, 'select * from ord');
    expect(found.map(r => [r.caption, r.meta])).toEqual([
      ['orders', 'rows of orders · 資料表 · 資料庫'], ['order_items', '資料表 · 資料庫'],
    ]);
  });

  test('and are not there before it', async () => {
    const ace = mount();
    await settle();
    expect(rowsOfPopup(ace, 'select * from ord')).toEqual([]);
  });
});

describe('what the tab did before', () => {
  test('a draft, a run and the tab with no connection are as they were', async () => {
    const drafts = openDrafts('');
    drafts.write({
      id: '9', text: 'SELECT 1', connKey: '', database: '', maxRows: 100,
    });
    const ace = mount({ draftId: '9' });
    await settle();
    expect(ace.getValue()).toBe('SELECT 1');
    act(() => { ace.state.commands.sqlConsoleRun.exec(); });
    expect(runs[0].plan.maxRows).toBe(100);
  });
});

describe('working from the tree', () => {
  const menuItems = () => Array.from(tab.container.querySelectorAll('.fake-menu li'));
  const rightClick = row => act(() => {
    Simulate.contextMenu(row, { clientX: 30, clientY: 40 });
  });
  const choose = key => act(() => { menuItems().find(li => li.className === key).click(); });
  const opened = async (more, names) => {
    const ace = await loaded(more, names);
    act(() => ace.type('SELECT 99'));
    return ace;
  };
  const transfer = () => ({
    data: {},
    get types() { return Object.keys(this.data); },
    setData(type, value) { this.data[type] = value; },
    getData(type) { return this.data[type] || ''; },
  });

  test('a double click on a table runs its first rows as the tab\'s run, and the editor keeps its text', async () => {
    const ace = await opened();
    dbl(rowOf('orders'));
    expect(startRun).toHaveBeenCalledTimes(1);
    const { plan } = runs[0];
    expect(plan).toMatchObject({ scope: 'object', text: null, subject: orders.ref, maxRows: 1000 });
    expect(plan.units.map(u => u.sql)).toEqual(['SELECT * FROM orders']);
    expect(JSON.stringify(plan)).not.toContain(PASSWORD);
    expect(ace.getValue()).toBe('SELECT 99');
    expect(tab.container.querySelector('.btn').textContent).toBe('停止');
    act(() => { tab.container.querySelector('.btn').click(); });
    expect(runs[0].cancel).toHaveBeenCalledTimes(1);
  });

  test('Enter does the same on the selected row', async () => {
    await opened();
    act(() => { Simulate.click(rowOf('order_items')); });
    act(() => {
      Simulate.keyDown(tab.container.querySelector('.chiner-sqlconsole-catalog-tree'), { key: 'Enter' });
    });
    expect(runs[0].plan.units.map(u => u.sql)).toEqual(['SELECT * FROM order_items']);
  });

  test('is refused while a run goes on and while the question waits, with a word to say so', async () => {
    const ace = await opened();
    press(ace);
    dbl(rowOf('orders'));
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(Message.warring).toHaveBeenCalledWith({ title: '這個分頁正在執行查詢，請先停止它，或等它結束。' });
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[{ kind: 'count', count: 1 }]])));
    Message.warring.mockClear();
    act(() => ace.type('DROP TABLE t'));
    press(ace);
    dbl(rowOf('orders'));
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(Message.warring).toHaveBeenCalledTimes(1);
  });

  test('the menu of a table has an icon on every item, and its run greyed while a run goes on', async () => {
    const ace = await opened();
    rightClick(rowOf('orders'));
    expect(menuItems().map(li => li.textContent)).toEqual([
      'fa-table|檢視前幾列', 'fa-file-code-o|檢視定義', 'fa-i-cursor|插入名稱',
      'fa-pencil-square-o|插入 SELECT 陳述式', 'fa-pencil-square-o|插入 INSERT 陳述式',
      'fa-pencil-square-o|插入 UPDATE 陳述式', 'fa-pencil-square-o|插入 DELETE 陳述式',
      'fa-copy|複製名稱', 'fa-refresh|重新整理',
    ]);
    expect(menuItems().every(li => li.textContent.split('|')[0].length > 0)).toBe(true);
    expect(menuItems().map(li => li.style.opacity).join()).toBe(',,,,,,,,');
    press(ace);
    rightClick(rowOf('orders'));
    expect(menuItems().map(li => li.style.opacity).join()).toBe('0.45,,,,,,,,');
    choose('firstRows');
    expect(Message.warring).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  test('a row with nothing to do has no menu, and a group has Refresh', async () => {
    await opened();
    rightClick(rowOf('資料表'));
    expect(menuItems().map(li => li.className)).toEqual(['refresh']);
    caret(rowOf('orders'));
    rightClick(rowOf('欄位'));
    expect(menuItems()).toHaveLength(1);
  });

  test('insert name puts the name at the cursor as one step of its own, and the draft follows', async () => {
    const ace = await opened();
    ace.state.operations.length = 0;
    rightClick(rowOf('orders'));
    choose('insertName');
    expect(ace.state.operations).toEqual(['mark', 'start catalogInsert', 'end', 'mark']);
    expect(ace.getValue()).toBe('SELECT 99 orders');
    expect(editors[0].focus).toHaveBeenCalled();
  });

  test('a name is written as stored: a reserved word or a space is quoted', async () => {
    const ace = await opened({}, [table(null, 'order'), table(null, 'Order Items')]);
    act(() => ace.type('SELECT * FROM '));
    dbl(rowOf('order'));
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(runs[0].plan.units[0].sql).toBe('SELECT * FROM `order`');
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[{ kind: 'count', count: 1 }]])));
    rightClick(rowOf('Order Items'));
    choose('insertName');
    expect(ace.getValue()).toBe('SELECT * FROM `Order Items`');
  });

  test('a column is inserted by a double click, and copied by the menu', async () => {
    const ace = await opened({ columns: new Map([[orders.id, columns]]) });
    caret(rowOf('orders'));
    dbl(rowOf('id'));
    expect(ace.getValue()).toBe('SELECT 99 id');
    rightClick(rowOf('note'));
    expect(menuItems().map(li => li.className)).toEqual(['insertName', 'copyName']);
    choose('copyName');
    expect(Copy).toHaveBeenCalledWith('note', '已複製');
  });

  test('copy writes the name as SQL does, and Ctrl+C copies the selected row', async () => {
    await opened();
    act(() => { Simulate.click(rowOf('orders')); });
    act(() => {
      Simulate.keyDown(tab.container.querySelector('.chiner-sqlconsole-catalog-tree'), {
        key: 'c', ctrlKey: true,
      });
    });
    expect(Copy).toHaveBeenCalledWith('orders', '已複製');
  });

  test('objects and columns are dragged with their name as stored, and nothing else is', async () => {
    await opened({ columns: new Map([[orders.id, columns]]) });
    caret(rowOf('orders'));
    const draggable = row => row.getAttribute('draggable');
    expect(draggable(rowOf('orders'))).toBe('true');
    expect(draggable(rowOf('id'))).toBe('true');
    expect(draggable(rowOf('資料表'))).toBe('false');
    expect(draggable(rowOf('欄位'))).toBe('false');
    const dataTransfer = transfer();
    act(() => { Simulate.dragStart(rowOf('order_items'), { dataTransfer }); });
    expect(dataTransfer.effectAllowed).toBe('copy');
    expect(readTableDrag(dataTransfer)).toEqual([{
      source: 'database', parts: ['order_items'], style: outline.style,
    }]);
  });

  test('refresh of a table reads its details again, of a group the whole catalog', async () => {
    await opened({ columns: new Map([[orders.id, columns]]) });
    rightClick(rowOf('orders'));
    choose('refreshObject');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    expect(fake.log.details[0].arg).toEqual([orders.ref]);
    rightClick(rowOf('資料表'));
    choose('refresh');
    await settle();
    expect(fake.log.outline).toHaveLength(2);
  });

  test('nothing is offered while the catalog is not read', async () => {
    mount();
    await settle();
    rightClick(rowOf('Main'));
    expect(menuItems()).toHaveLength(0);
  });
});

describe('definitions', () => {
  const routine = objectOf('procedure', null, 'close_month');
  const trigger = objectOf('trigger', null, 'trg_orders', '', { parent: 'orders' });
  const menuItems = () => Array.from(tab.container.querySelectorAll('.fake-menu li'));
  const withRoutines = async () => {
    mount();
    await settle();
    await answerWith(fake.log.outline, 0, {
      outline,
      contents: new Map([[schemaKey(null), contentsOf([
        ['table', [orders]], ['procedure', [routine]], ['trigger', [trigger]],
      ])]]),
    });
    openModal.mockClear();
  };

  test('a double click on a procedure or a trigger shows it in a dialog nothing can be typed in', async () => {
    await withRoutines();
    dbl(rowOf('預存程序'));
    dbl(rowOf('close_month'));
    expect(openModal).toHaveBeenCalledTimes(1);
    expect(openModal.mock.calls[0][1]).toMatchObject({ plain: true, title: 'close_month' });
    expect(fake.log.source.map(c => c.arg)).toEqual([routine.ref]);
    dbl(rowOf('觸發程序'));
    dbl(rowOf('trg_orders'));
    expect(openModal).toHaveBeenCalledTimes(2);
    // the lane reads one definition at a time
    await answerWith(fake.log.source, 0, {
      text: 'x', origin: 'database', truncated: false, length: 1,
    });
    expect(fake.log.source.map(c => c.arg)).toEqual([routine.ref, trigger.ref]);
  });

  test('a table\'s definition is in its menu, and the menu of a procedure has no first rows', async () => {
    await withRoutines();
    act(() => { Simulate.contextMenu(rowOf('orders'), { clientX: 5, clientY: 5 }); });
    expect(menuItems().map(li => li.className)).toEqual([
      'firstRows', 'showDefinition', 'insertName', 'statement.select', 'statement.insert',
      'statement.update', 'statement.delete', 'copyName', 'refreshObject']);
    act(() => { menuItems()[1].click(); });
    expect(fake.log.source.map(c => c.arg)).toEqual([orders.ref]);
    dbl(rowOf('預存程序'));
    act(() => { Simulate.contextMenu(rowOf('close_month'), { clientX: 5, clientY: 5 }); });
    expect(menuItems().map(li => li.className)).toEqual([
      'showSource', 'statement.call', 'insertName', 'copyName']);
  });
});

describe('statements from the tree', () => {
  const routine = objectOf('procedure', null, 'close_month');
  const menuItems = () => Array.from(tab.container.querySelectorAll('.fake-menu li'));
  const rightClick = row => act(() => { Simulate.contextMenu(row, { clientX: 5, clientY: 5 }); });
  const choose = key => act(() => { menuItems().find(li => li.className === key).click(); });
  const withColumns = { columns: new Map([[orders.id, columns]]) };
  const keyed = {
    kind: 'table',
    columns: [
      { name: 'id', type: 'int', nullable: false, key: 'primary', comment: '' },
      { name: 'note', type: 'varchar(40)', nullable: true, key: null, comment: '' },
    ],
    indexes: [],
    keys: [{ name: 'pk', type: 'primary', columns: ['id'], references: null }],
  };
  const ready = value => ({ status: 'ready', value });

  test('an INSERT or a SELECT is written from the columns the outline carried, at once, on its own line', async () => {
    const ace = await loaded(withColumns);
    act(() => ace.type('SELECT 99'));
    rightClick(rowOf('orders'));
    choose('statement.insert');
    await settle();
    expect(fake.log.details).toHaveLength(0);
    expect(ace.getValue()).toBe(
      'SELECT 99\nINSERT INTO orders (id, note)\nVALUES (<id int>, <note varchar(40)>);');
    expect(startRun).not.toHaveBeenCalled();
    expect(ace.state.operations).toContain('start catalogInsert');
    rightClick(rowOf('orders'));
    choose('statement.select');
    await settle();
    expect(ace.getValue()).toContain('SELECT id, note\nFROM orders;');
  });

  test('an UPDATE waits for the keys, and is written when they are there', async () => {
    const ace = await loaded(withColumns);
    act(() => ace.type(''));
    rightClick(rowOf('orders'));
    choose('statement.update');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    expect(ace.getValue()).toBe('');
    await answerWith(fake.log.details, 0, [ready(keyed)]);
    expect(ace.getValue()).toBe('UPDATE orders\nSET note = <note varchar(40)>\nWHERE id = <id int>;');
    rightClick(rowOf('orders'));
    choose('statement.delete');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    expect(ace.getValue()).toContain('\nDELETE FROM orders\nWHERE id = <id int>;');
  });

  test('a table whose outline carried no columns waits for them, for an INSERT too', async () => {
    const ace = await loaded();
    rightClick(rowOf('orders'));
    choose('statement.insert');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    await answerWith(fake.log.details, 0, [ready(keyed)]);
    expect(ace.getValue()).toContain('INSERT INTO orders (id, note)');
  });

  test('a failure to read them says so and writes nothing', async () => {
    const ace = await loaded();
    act(() => ace.type('SELECT 1'));
    rightClick(rowOf('orders'));
    choose('statement.update');
    await settle();
    fake.log.details[0].reject(failure('IO', 'tool broke'));
    await settle();
    expect(Message.error).toHaveBeenCalledWith({ title: '讀取失敗：tool broke' });
    expect(ace.getValue()).toBe('SELECT 1');
  });

  test('a routine is called with placeholders for its parameters, and the OUT one is shown', async () => {
    const ace = mount();
    await settle();
    act(() => ace.type(''));
    await answerWith(fake.log.outline, 0, {
      outline,
      contents: new Map([[schemaKey(null), contentsOf([['procedure', [routine]]])]]),
    });
    dbl(rowOf('預存程序'));
    rightClick(rowOf('close_month'));
    expect(menuItems().map(li => li.className)).toEqual([
      'showSource', 'statement.call', 'insertName', 'copyName']);
    choose('statement.call');
    await settle();
    expect(fake.log.details[0].arg).toEqual([routine.ref]);
    await answerWith(fake.log.details, 0, [ready({
      kind: 'routine',
      params: [
        { name: 'p_from', type: 'date', mode: 'in' },
        { name: 'p_total', type: 'numeric', mode: 'out' },
      ],
      returns: 'none',
    })]);
    expect(ace.getValue()).toBe(
      'CALL close_month(<p_from date>, @p_total);\nSELECT @p_total AS p_total;');
    expect(startRun).not.toHaveBeenCalled();
  });

  test('a statement the user did not touch cannot run: it stops at its first placeholder', async () => {
    const ace = await loaded(withColumns);
    rightClick(rowOf('orders'));
    choose('statement.insert');
    await settle();
    expect(ace.getValue()).toContain('<id int>');
  });
});

describe('the editor works whatever the sidebar is doing', () => {
  const { catalogTarget } = jest.requireMock('../src/lib/sqlconsole/catalog/target');

  test('a target that cannot be made is no target: the tab and its editor are there', async () => {
    catalogTarget.mockImplementationOnce(() => { throw new Error('not implemented'); });
    const ace = mount();
    await settle();
    expect(sidebar().textContent).toContain('選好資料庫連線後');
    act(() => ace.type('SELECT 1'));
    expect(ace.getValue()).toBe('SELECT 1');
  });

  test('a tree that cannot be drawn says so with Retry, and the editor keeps what was typed', async () => {
    // React reports the error it handed to the boundary; that report is not the test's
    const reported = console.error.getMockImplementation();
    console.error.mockImplementation(() => {});
    const ace = mount();
    await settle();
    act(() => ace.type('SELECT 1'));
    // an answer of a shape nobody foresaw
    await answerWith(fake.log.outline, 0, {
      outline,
      contents: new Map([[schemaKey(null), {
        groups: null, triggersOf: new Map(), columns: null,
      }]]),
    });
    expect(sidebar().textContent).toContain('資料庫樹出了問題');
    expect(ace.getValue()).toBe('SELECT 1');
    expect(tab.container.querySelector('.fake-ace')).not.toBeNull();
    expect(tab.container.querySelector('.btn').textContent).toBe('執行');
    console.error.mockImplementation(reported);
  });
});
