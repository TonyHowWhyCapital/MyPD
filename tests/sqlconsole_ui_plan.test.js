/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils';
import { startRun } from '../src/lib/sqlconsole/run';
import {
  PASSWORD, USER, clickText, dataSource, harness, mount, outcomeOf, press, rowsItem, runs, tab,
  text,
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
// the sidebar is a stand-in that keeps what the tab hands it for the tree: the host
jest.mock('../src/app/container/sqlconsole/catalog/CatalogSidebar', () => {
  const stub = ({ hostRef }) => {
    global.mockHost = hostRef;
    return null;
  };
  return { __esModule: true, default: stub };
});
/* eslint-enable global-require */

harness();

const host = () => global.mockHost.current;
const FIRST_ROWS = { kind: 'table', schema: 'sales', name: 'Orders', parent: null, specific: null };

describe('a run that is not the editor\'s text, as the database tree asks for it', () => {
  test('is the tab\'s run: a plan of scope object with no text, the subject, and no secret', () => {
    const ace = mount();
    act(() => ace.type('SELECT 99'));
    let answer;
    act(() => { answer = host().runObject('SELECT * FROM sales.Orders', FIRST_ROWS); });
    expect(answer).toBe('started');
    expect(runs).toHaveLength(1);
    const { plan, deps } = runs[0];
    expect(plan).toMatchObject({
      scope: 'object', text: null, subject: FIRST_ROWS, dialect: 'mysql', maxRows: 1000,
    });
    expect(plan.units.map(u => [u.sql, u.span.start, u.line, u.oneSelect])).toEqual([
      ['SELECT * FROM sales.Orders', 0, 1, true]]);
    expect(JSON.stringify(plan)).not.toContain(PASSWORD);
    expect(JSON.stringify(plan)).not.toContain(USER);
    expect(deps.conn.properties.password).toBe(PASSWORD);
    expect(ace.getValue()).toBe('SELECT 99');
  });

  test('the summary says whose rows they are, and nothing of it reaches the editor', () => {
    const ace = mount();
    act(() => ace.type('SELECT 99'));
    act(() => { host().runObject('SELECT * FROM sales.Orders', FIRST_ROWS); });
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    expect(tab.container.querySelector('.fake-grid').textContent).toBe('grid:id:2:null');
    clickText('.chiner-sqlconsole-panel-tab', '執行摘要');
    expect(text()).toContain('sales.Orders 的前幾列');
    expect(ace.getValue()).toBe('SELECT 99');
    expect(ace.state.annotations).toEqual([]);
    expect(ace.state.markers).toEqual([]);
  });

  test('a failure of it marks nothing in the editor and selects nothing there', () => {
    const ace = mount();
    act(() => ace.type('SELECT nme FROM t'));
    act(() => { host().runObject('SELECT * FROM sales.Orders', FIRST_ROWS); });
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[{
      kind: 'error', code: 'SQL_ERROR', message: 'no such table', position: 7,
    }]], { reason: 'failed', unit: 0 })));
    expect(ace.state.annotations).toEqual([]);
    expect(ace.state.markers).toEqual([]);
    expect(tab.container.querySelector('.chiner-sqlconsole-summary-row-link')).toBeNull();
  });

  test('is refused while a run goes on and while the question waits, and says so', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    press(ace);
    let answer;
    act(() => { answer = host().runObject('SELECT * FROM t', FIRST_ROWS); });
    expect(answer).toBe('busy');
    expect(startRun).toHaveBeenCalledTimes(1);
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    act(() => { answer = host().runObject('SELECT * FROM t', FIRST_ROWS); });
    expect(answer).toBe('started');
  });

  test('is refused while the question before a dangerous run waits', () => {
    const ace = mount();
    act(() => ace.type('DROP TABLE t'));
    press(ace);
    let answer;
    act(() => { answer = host().runObject('SELECT * FROM t', FIRST_ROWS); });
    expect(answer).toBe('busy');
    expect(startRun).not.toHaveBeenCalled();
  });

  test('is refused without a complete connection, and for text with nothing to run', () => {
    const incomplete = { dbConn: [{ ...dataSource.dbConn[0], properties: { url: '' } }] };
    mount({ dataSource: incomplete, getDataSource: () => incomplete });
    let answer;
    act(() => { answer = host().runObject('SELECT * FROM t', FIRST_ROWS); });
    expect(answer).toBe('noTarget');
  });

  test('blank text is nothing to run', () => {
    mount();
    let answer;
    act(() => { answer = host().runObject('  ', FIRST_ROWS); });
    expect(answer).toBe('empty');
    expect(startRun).not.toHaveBeenCalled();
  });

  test('the shell of the tab is what a call of the catalog reads from: the latest model and config', () => {
    mount();
    const { shell } = host();
    expect(shell.getDataSource()).toBe(dataSource);
    expect(shell.getConfig()).toEqual({});
    expect(shell.projectFile).toBe('');
  });
});
