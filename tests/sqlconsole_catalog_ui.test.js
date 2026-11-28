/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { FormatMessage, __editors as editors } from 'components';
import SqlConsole from '../src/app/container/sqlconsole';
import { getUiState, setUiState } from '../src/lib/middle';
import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import { setCalls } from '../src/lib/sqlconsole/catalog/store';
import { openDrafts } from '../src/lib/sqlconsole/drafts';
import {
  dataSource, harness, mount, outcomeOf, runs, tab, unmount,
} from './sqlconsole_ui_fake';
import { splitters } from './sqlconsole_components_fake';
import {
  contentsOf, failure, fakeCalls, flush, outlineOf, table, viewObject,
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
const sidebar = () => tab.container.querySelector('.chiner-sqlconsole-catalog');
const linkOf = text => Array.from(tab.container.querySelectorAll('.chiner-sqlconsole-catalog-note-link'))
  .find(a => a.textContent === text);

const loaded = async (more) => {
  const ace = mount();
  await settle();
  await answerWith(fake.log.outline, 0, answer(more));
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
    dbl(rowOf('orders'));
    expect(labels()).toContain('欄位');
    expect(rowOf('id').textContent).toBe('idint不可為空');
    expect(fake.log.details).toHaveLength(0);
  });

  test('after a note row when it did not, and the answer replaces the note', async () => {
    await loaded();
    dbl(rowOf('orders'));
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
    dbl(rowOf('orders'));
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
    dbl(rowOf('orders'));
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
    dbl(rowOf('orders'));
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
