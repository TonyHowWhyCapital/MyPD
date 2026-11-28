/**
 * @jest-environment jsdom
 */
import { act, Simulate } from 'react-dom/test-utils';
import path from 'path';
import { userDataDir } from '../src/lib/middle';
import { draftDir, openDrafts } from '../src/lib/sqlconsole/drafts';
import {
  harness, mount, mountTabs, runs, tab, unmount,
} from './sqlconsole_ui_fake';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(), { virtual: true });
jest.mock('../src/lib/middle', () => require('./sqlconsole_components_fake').middleMock());
jest.mock('../src/lib/sqlconsole/run', () => ({ startRun: jest.fn() }));
jest.mock('../src/lib/listener', () => ({ addDomResize: jest.fn(), removeDomResize: jest.fn() }));
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/components/splitter', () => require('./sqlconsole_components_fake').splitterMock());
jest.mock('../src/components/splitter/style/index.less', () => ({}));
jest.mock('../src/components/resultgrid',
  () => require('./sqlconsole_components_fake').gridMock());
jest.mock('../src/app/container/sqlconsole/style/index.less', () => ({}));
jest.mock('../src/app/container/sqlconsole/catalog/style/index.less', () => ({}));
jest.mock('../src/lib/sqlconsole/catalog/target', () => require('./sqlconsole_catalog_fixtures').targetMock());
/* eslint-enable global-require */

harness();

// the database the connection's own address names is `sales`
const project = () => path.join(userDataDir(), 'p.pdma.json');
const tabOf = key => (key ? tab.container.querySelector(`[data-tab="${key}"]`) : tab.container);
const databaseShown = key => tabOf(key).querySelectorAll('select')[1].value;
const pickDatabase = (value, key) => act(() => {
  Simulate.change(tabOf(key).querySelectorAll('select')[1], { target: { value } });
});
const tabs = (...ids) => ids.map(id => ({ draftId: id, tabKey: `t${id}` }));

describe('a query tab that opens with nothing kept', () => {
  test('a second tab opens on the database picked in the first, and runs there', () => {
    mountTabs(tabs('1'), 't1', { projectFile: project() });
    pickDatabase('shop', 't1');
    const aces = mountTabs(tabs('1', '2'), 't2', { projectFile: project() });
    expect(databaseShown('t2')).toBe('shop');
    act(() => aces.t2.type('SELECT DATABASE()'));
    act(() => { tabOf('t2').querySelector('.btn').click(); });
    expect(runs).toHaveLength(1);
    expect(runs[0].plan.database).toBe('shop');
    expect(runs[0].plan.conn.database).toBe('shop');
  });

  test('a database picked but never typed in is there when the tab opens again', () => {
    mount({ projectFile: project() });
    pickDatabase('shop');
    unmount();
    mount({ projectFile: project() });
    expect(databaseShown()).toBe('shop');
  });

  test('so is one whose text was emptied', () => {
    const ace = mount({ projectFile: project() });
    act(() => ace.type('SELECT 1'));
    pickDatabase('shop');
    act(() => ace.type(''));
    unmount();
    expect(openDrafts(draftDir(userDataDir(), project())).ids()).toEqual([]);
    mount({ projectFile: project() });
    expect(databaseShown()).toBe('shop');
  });

  test('a kept draft that never picked one opens on the connection\'s own database', () => {
    openDrafts(draftDir(userDataDir(), project())).write({
      id: '2', text: 'SELECT 2', connKey: '', database: '', maxRows: 1000,
    });
    mount({ projectFile: project() });
    pickDatabase('shop');
    unmount();
    mount({ projectFile: project(), draftId: '3' });
    expect(databaseShown()).toBe('shop');
    unmount();
    const kept = mount({ projectFile: project(), draftId: '2' });
    expect(kept.getValue()).toBe('SELECT 2');
    expect(databaseShown()).toBe('sales');
  });

  test('follows the tab in front, not the last pick', () => {
    const projectFile = project();
    mountTabs(tabs('1'), 't1', { projectFile });
    pickDatabase('shop', 't1');
    mountTabs(tabs('1', '2'), 't2', { projectFile });
    pickDatabase('hr', 't2');
    mountTabs(tabs('1', '2'), 't1', { projectFile });
    mountTabs(tabs('1', '2', '3'), 't3', { projectFile });
    expect(databaseShown('t1')).toBe('shop');
    expect(databaseShown('t2')).toBe('hr');
    expect(databaseShown('t3')).toBe('shop');
  });

  test('a tab that is not in front does not change where the next one opens', () => {
    const projectFile = project();
    mountTabs(tabs('1'), 't1', { projectFile });
    pickDatabase('shop', 't1');
    mountTabs(tabs('1', '2'), 't1', { projectFile });
    pickDatabase('hr', 't2');
    mountTabs(tabs('1', '2', '3'), 't3', { projectFile });
    expect(databaseShown('t3')).toBe('shop');
  });

  test('in a project without a file the second tab follows the first; once it has a file nothing is left in memory', () => {
    mountTabs(tabs('1'), 't1', { projectFile: '' });
    pickDatabase('shop', 't1');
    mountTabs(tabs('1', '2'), 't2', { projectFile: '' });
    expect(databaseShown('t2')).toBe('shop');
    mountTabs(tabs('1', '2'), 't2', { projectFile: project() });
    expect(openDrafts('').target()).toEqual({ connKey: '', database: '' });
    expect(openDrafts('').read('5').database).toBe('');
    mountTabs(tabs('1', '2', '3'), 't3', { projectFile: project() });
    expect(databaseShown('t3')).toBe('shop');
  });
});
