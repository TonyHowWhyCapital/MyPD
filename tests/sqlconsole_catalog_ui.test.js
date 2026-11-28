/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { FormatMessage, __editors as editors } from 'components';
import SqlConsole from '../src/app/container/sqlconsole';
import { setCalls } from '../src/lib/sqlconsole/catalog/store';
import { dataSource, mount, outcomeOf, runs, tab } from './sqlconsole_ui_fake';
import { fake, sizes } from './sqlconsole_catalog_mocks';
import {
  answer, answerWith, caret, columns, dbl, harnessCatalog, labels, linkOf, loaded, orders,
  rowOf, rowsOf, settle, sidebar,
} from './sqlconsole_catalog_ui_fake';
import { failure, table } from './sqlconsole_catalog_fixtures';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(),
  { virtual: true });
jest.mock('../src/lib/middle', () => require('./sqlconsole_components_fake').middleMock());
jest.mock('../src/lib/sqlconsole/run', () => ({ startRun: jest.fn() }));
jest.mock('../src/lib/listener', () => require('./sqlconsole_catalog_mocks').listenerMock());
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/components/splitter',
  () => require('./sqlconsole_components_fake').splitterMock());
jest.mock('../src/components/splitter/style/index.less', () => ({}));
jest.mock('../src/components/resultgrid',
  () => require('./sqlconsole_components_fake').gridMock());
jest.mock('../src/app/container/sqlconsole/style/index.less', () => ({}));
jest.mock('../src/app/container/sqlconsole/catalog/style/index.less', () => ({}));
jest.mock('../src/lib/sqlconsole/catalog/target',
  () => require('./sqlconsole_catalog_fixtures').targetMock());
jest.mock('react-window', () => require('./sqlconsole_catalog_mocks').reactWindowMock());
/* eslint-enable global-require */

harnessCatalog();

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
    sizes.tree = { width: 240, height: 66 };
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

  test('Enter on a read that failed reads again, so the keys alone get past a failure', async () => {
    mount();
    await settle();
    fake.log.outline[0].reject(failure('LOGIN', 'wrong password'));
    await settle();
    key('ArrowDown');
    key('ArrowDown');
    key('Enter');
    await settle();
    expect(fake.log.outline).toHaveLength(2);
  });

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
  test('a failure the tool has words for is said in them, the database\'s own message after', async () => {
    mount();
    await settle();
    fake.log.outline[0].reject(failure('LOGIN_FAILED', 'FATAL: password authentication failed'));
    await settle();
    expect(labels()).toEqual([
      'Main', '讀取失敗：登入失敗，請檢查帳號與密碼（FATAL: password authentication failed）重試']);
  });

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

