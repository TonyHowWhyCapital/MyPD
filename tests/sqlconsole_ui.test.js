/**
 * @jest-environment jsdom
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react-dom/test-utils';
import { Message, openModal } from 'components';
import { openDrafts } from '../src/lib/sqlconsole/drafts';
import { startRun } from '../src/lib/sqlconsole/run';
import {
  PASSWORD, USER, click, harness, mount, outcomeOf, press, rowsItem, runs, tab, unmount,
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

describe('Run', () => {
  test('a selection keeps the offsets and lines of the editor in the plan', () => {
    const ace = mount();
    const all = 'SELECT 1;\nUPDATE t SET a = 1 WHERE b = 2;\nSELECT 3;';
    act(() => ace.type(all));
    const from = all.indexOf('UPDATE');
    ace.select(from, from + 'UPDATE t SET a = 1 WHERE b = 2;'.length);
    press(ace);
    expect(runs).toHaveLength(1);
    const { plan } = runs[0];
    expect(plan.scope).toBe('selection');
    expect(plan.units).toHaveLength(1);
    expect(plan.units[0].span.start).toBe(from);
    expect(plan.units[0].line).toBe(2);
    expect(plan.text).toBe(all);
    expect(plan.dialect).toBe('mysql');
  });

  test('with nothing selected the whole text runs', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1;\nSELECT 2;'));
    press(ace);
    expect(runs[0].plan.scope).toBe('all');
    expect(runs[0].plan.units.map(u => u.sql)).toEqual(['SELECT 1', 'SELECT 2']);
  });

  test('the plan holds no user name and no password, and the tool gets the connection apart', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    press(ace);
    const { plan, deps } = runs[0];
    expect(JSON.stringify(plan)).not.toContain(PASSWORD);
    expect(JSON.stringify(plan)).not.toContain(USER);
    expect(plan.conn).toEqual({
      key: 'c1', name: 'Main', host: 'db.example:3306', database: 'sales',
    });
    expect(deps.conn.properties.password).toBe(PASSWORD);
  });

  test('blank text starts nothing', () => {
    const ace = mount();
    act(() => ace.type('  \n -- only a comment'));
    press(ace);
    expect(startRun).not.toHaveBeenCalled();
  });

  test('a selection never widens to the whole text: blanks or several cursors run nothing', () => {
    Message.warring.mockClear();
    const ace = mount();
    const all = 'SELECT 1;\n\nUPDATE t SET a = 1 WHERE b = 2;';
    act(() => ace.type(all));
    ace.select(all.indexOf('\n'), all.indexOf('UPDATE'));
    press(ace);
    ace.select(0, 8);
    ace.inMultiSelectMode = true;
    press(ace);
    expect(startRun).not.toHaveBeenCalled();
    expect(Message.warring).toHaveBeenCalledTimes(2);
  });

  test('a database chosen on one connection is not taken along to another', () => {
    const drafts = openDrafts('');
    drafts.write({
      id: '7', text: 'SELECT 1', connKey: '', database: 'archive', maxRows: 1000,
    });
    press(mount({ draftId: '7' }));
    expect(runs[0].plan.database).toBe('');
    expect(runs[0].plan.conn.database).toBe('sales');
    unmount();
    drafts.write({
      id: '8', text: 'SELECT 1', connKey: 'c1', database: 'archive', maxRows: 1000,
    });
    press(mount({ draftId: '8' }));
    expect(runs[1].plan.database).toBe('archive');
    expect(runs[1].plan.conn.database).toBe('archive');
  });

  test('Run cannot start twice: the key and the button do nothing while a run goes on', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    press(ace);
    press(ace);
    press(ace);
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(tab.container.querySelector('.btn').textContent).toBe('停止');
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    expect(tab.container.querySelector('.btn').textContent).toContain('執行');
    press(ace);
    expect(startRun).toHaveBeenCalledTimes(2);
  });

  test('Stop cancels the run, and a closing tab cancels it only once more', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    press(ace);
    click('.btn');
    expect(runs[0].cancel).toHaveBeenCalledTimes(1);
    expect(tab.container.querySelector('.btn').textContent).toBe('正在停止…');
    unmount();
    expect(runs[0].cancel).toHaveBeenCalledTimes(1);
  });

  test('unmounting a tab with a run going on cancels it exactly once', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    press(ace);
    unmount();
    expect(runs[0].cancel).toHaveBeenCalledTimes(1);
  });

  test('unmounting after the run ended cancels nothing', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    press(ace);
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    unmount();
    expect(runs[0].cancel).not.toHaveBeenCalled();
  });

  test('closing the tab is asked about only while a run goes on', () => {
    const ace = mount();
    const { busyMessage } = tab.props.hasRender.mock.calls[0][0];
    expect(busyMessage()).toBeUndefined();
    act(() => ace.type('SELECT 1'));
    press(ace);
    expect(busyMessage()).toContain('查詢正在執行');
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    expect(busyMessage()).toBeUndefined();
    unmount();
    expect(tab.props.hasDestory).toHaveBeenCalledTimes(1);
  });
});

describe('the question before a dangerous run', () => {
  const ask = () => {
    const ace = mount();
    act(() => ace.type('DROP TABLE orders;\nDELETE FROM orders;'));
    press(ace);
    const [body, params] = openModal.mock.calls[0];
    return { ace, body, params };
  };

  test('names the connection and lists the statements with their lines, and never a secret', () => {
    const { body, params } = ask();
    expect(startRun).not.toHaveBeenCalled();
    const html = renderToStaticMarkup(body);
    ['Main', 'db.example:3306', 'sales', 'DROP TABLE orders', 'DELETE FROM orders', '第 1 行', '第 2 行']
      .forEach(part => expect(html).toContain(part));
    [PASSWORD, USER].forEach(secret => expect(html).not.toContain(secret));
    expect(JSON.stringify(params.buttons.map(b => b.props.children))).not.toContain(PASSWORD);
  });

  test('Esc, the cross and Enter count as no, and the next run asks again', () => {
    const { ace, params } = ask();
    act(() => params.onClose());
    expect(startRun).not.toHaveBeenCalled();
    expect(tab.container.querySelector('.btn').textContent).toContain('執行');
    press(ace);
    expect(openModal).toHaveBeenCalledTimes(2);
    act(() => openModal.mock.calls[1][1].onEnter());
    expect(startRun).not.toHaveBeenCalled();
    expect(params.buttons[0].key).toBe('cancel');
    expect(params.buttons[0].props.type).toBe('primary');
  });

  test('the run button of the question starts the run, once', () => {
    const { params } = ask();
    act(() => params.buttons[1].props.onClick());
    act(() => params.onClose());
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  test('while the question is open Run does nothing', () => {
    const { ace } = ask();
    press(ace);
    expect(openModal).toHaveBeenCalledTimes(1);
    expect(tab.container.querySelector('.btn').disabled).toBe(true);
  });
});

