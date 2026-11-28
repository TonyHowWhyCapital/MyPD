/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import SqlConsole from '../src/app/container/sqlconsole';
import { getUiState, setUiState } from '../src/lib/middle';
import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import { view } from '../src/lib/sqlconsole/catalog/store';
import { openDrafts } from '../src/lib/sqlconsole/drafts';
import { dataSource, mount, runs, tab, unmount } from './sqlconsole_ui_fake';
import { splitters } from './sqlconsole_components_fake';
import { fake, resizers, sizes } from './sqlconsole_catalog_mocks';
import {
  answer, answerWith, dbl, harnessCatalog, labels, loaded, outline, rowOf, rowsOf,
  settle, sidebar,
} from './sqlconsole_catalog_ui_fake';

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
    act(() => resizers['sqlconsole-sidebar-tab']({ width: 480, height: 600 }));
    expect(sidebar().className).toContain('-rail');
    expect(setUiState).not.toHaveBeenCalled();
    act(() => resizers['sqlconsole-sidebar-tab']({ width: 900, height: 600 }));
    expect(sidebar().className).not.toContain('-rail');
  });

  test('the stored width is cut to leave the editor its room, whenever the body changes', async () => {
    getUiState.mockImplementation((key, fallback) => (key === 'sqlConsole.sidebar'
      ? { width: 500 } : fallback));
    mount();
    await settle();
    expect(sidebar().style.width).toBe('500px');
    act(() => resizers['sqlconsole-sidebar-tab']({ width: 700, height: 600 }));
    expect(sidebar().style.width).toBe('380px');
    expect(splitters.x).toMatchObject({ min: 160, keep: 320 });
  });

  test('a tab that was hidden has no width yet: the wish is drawn, and the list measures itself when shown', async () => {
    sizes.body = { width: 0, height: 0 };
    sizes.tree = { width: 0, height: 0 };
    await loaded();
    expect(sidebar().style.width).toBe('240px');
    expect(rowsOf()).toHaveLength(0);
    const tree = Object.keys(resizers).find(id => id.startsWith('sqlconsole-catalog-tree-'));
    act(() => resizers[tree]({ width: 240, height: 440 }));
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
      ['order_items', '資料表 · 資料庫'], ['orders', 'rows of orders · 資料表 · 資料庫'],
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

  test('on a database the tree is not offered on, the sidebar says so and reads nothing', async () => {
    const usual = catalogTarget.getMockImplementation();
    catalogTarget.mockImplementation((source, conn, database) => ({
      ...usual(source, conn, database), key: 'cat:held-back', dialect: 'oracle',
    }));
    try {
      const ace = mount();
      await settle();
      expect(sidebar().textContent).toContain('Oracle 連線目前不提供資料庫樹');
      expect(fake.log.outline).toHaveLength(0);
      expect(view('cat:held-back')).toBeNull();
      act(() => ace.type('SELECT 1'));
      expect(ace.getValue()).toBe('SELECT 1');
    } finally {
      catalogTarget.mockImplementation(usual);
    }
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

