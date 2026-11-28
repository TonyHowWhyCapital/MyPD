/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { __editors as editors } from 'components';
import SqlConsole from '../src/app/container/sqlconsole';
import { parseUnitFile } from '../src/lib/sqlconsole/model';
import {
  click, clickText, dataSource, harness, mount, outcomeOf, press, rowsItem, runs, tab,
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
/* eslint-enable global-require */

harness();

describe('the response', () => {
  const runScript = (script, items, stop) => {
    const ace = mount();
    act(() => ace.type(script));
    press(ace);
    const { plan } = runs[0];
    const finish = () => act(() => runs[0].finish(outcomeOf(plan, items, stop)));
    return {
      ace, plan, items, finish,
    };
  };

  test('a unit that ended shows at once, and the next one is running', () => {
    const { plan } = runScript('SELECT 1;\nSELECT 2;\nSELECT 3;');
    const unit = parseUnitFile(JSON.stringify({
      index: 0, ms: 4, cancelled: false, items: [rowsItem],
    }), plan.units[0]);
    act(() => runs[0].deps.onUnit(unit));
    expect(text()).toContain('正在 Main / sales 執行');
    const rows = tab.container.querySelectorAll('.chiner-sqlconsole-summary-row');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('成功');
    expect(rows[1].textContent).toContain('執行中');
    expect(rows[2].textContent).toContain('等待中');
  });

  test('a finished run shows its summary and opens the first result', () => {
    const { finish } = runScript('SELECT 1;\nSET @a = 1;', [[rowsItem], [{ kind: 'count', count: 5 }]]);
    finish();
    expect(tab.container.querySelector('.fake-grid').textContent).toBe('grid:id:2:null');
    expect(text()).toContain('結果 1');
    clickText('.chiner-sqlconsole-panel-tab', '執行摘要');
    const rows = Array.from(tab.container.querySelectorAll('.chiner-sqlconsole-summary-row'));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('#1');
    expect(rows[0].textContent).toContain('2');
    expect(rows[1].textContent).toContain('未回傳結果集');
    expect(rows[1].textContent).toContain('5');
  });

  test('a run that failed opens on the summary with the message of the database', () => {
    const { finish } = runScript('SELECT 1;\nSELECT x;', [
      [rowsItem],
      [{ kind: 'error', code: 'SQL_ERROR', message: 'Unknown column x' }],
    ], { reason: 'failed', unit: 1 });
    finish();
    expect(tab.container.querySelector('.fake-grid')).toBeNull();
    const rows = Array.from(tab.container.querySelectorAll('.chiner-sqlconsole-summary-row'));
    expect(rows[1].textContent).toContain('失敗');
    expect(rows[1].textContent).toContain('Unknown column x');
  });

  test('a run the database never saw shows the message of the tool', () => {
    const { finish } = runScript('SELECT 1', [], {
      reason: 'refused', error: { code: 'JAVA_NOT_FOUND', message: 'java: command not found' },
    });
    finish();
    expect(tab.container.querySelector('.chiner-sqlconsole-summary-refused')).not.toBeNull();
    expect(text()).toContain('SQL 沒有送到資料庫');
  });

  test('a click on a summary row selects its unit while the text is unchanged', () => {
    const { ace, finish } = runScript('SELECT 1;\nSELECT 2;', [[rowsItem], [{ ...rowsItem, no: 2 }, { kind: 'count', count: 1 }]]);
    finish();
    clickText('.chiner-sqlconsole-panel-tab', '執行摘要');
    click('.chiner-sqlconsole-summary-row', 1);
    expect(ace.state.selection).toEqual({ start: 10, end: 18 });
    act(() => ace.type('SELECT 1;\nSELECT 2; '));
    expect(tab.container.querySelector('.chiner-sqlconsole-summary-row-link')).toBeNull();
  });

  test('the marks of a failure vanish with the first edit', () => {
    const script = 'SELECT 1;\nSELECT nme FROM t;';
    const { ace, finish } = runScript(script, [
      [rowsItem],
      [{
        kind: 'error', code: 'SQL_ERROR', message: 'Unknown column nme', position: 7,
      }],
    ], { reason: 'failed', unit: 1 });
    finish();
    expect(ace.state.annotations).toEqual([
      expect.objectContaining({ row: 1, column: 7, type: 'error', text: 'Unknown column nme' }),
    ]);
    expect(ace.state.markers).toHaveLength(1);
    act(() => ace.type(`${script} `));
    expect(ace.state.annotations).toEqual([]);
    expect(ace.state.markers).toEqual([]);
  });
});

describe('table names in the editor', () => {
  const withModel = (extra) => {
    const model = {
      ...dataSource,
      entities: [{ id: '1', defKey: 'orders', defName: '訂單' }, { id: '2', defKey: 'order_items' }],
      views: [{ id: '3', defKey: 'v_orders', defName: '訂單檢視' }],
      ...extra,
    };
    return { dataSource: model, getDataSource: () => model };
  };
  const rowsOf = (ace) => {
    const found = [];
    ace.completers[0].getCompletions(ace, ace.session, ace.getCursorPosition(), '', (e, rows) => {
      found.push(...rows);
    });
    return found;
  };

  test('the tab attaches them to its editor when the editor loads, and to no other', () => {
    const ace = mount();
    expect(ace.completers.map(c => c.id)).toEqual(['sqlConsoleTableNames']);
    expect(ace.on).toHaveBeenCalledWith('beforeEndOperation', expect.any(Function));
    const other = mount();
    expect(other).not.toBe(ace);
    expect(other.completers).not.toBe(ace.completers);
  });

  test('the rows come from the model, with the kind written in the language of the tab', () => {
    const ace = mount(withModel());
    act(() => ace.type('select * from ord'));
    expect(rowsOf(ace).map(row => [row.caption, row.meta])).toEqual([
      ['order_items', '資料表'], ['orders', '訂單 · 資料表'], ['v_orders', '訂單檢視 · 檢視表'],
    ]);
  });

  test('the model of the moment is read: a table added later is offered with no new load', () => {
    let model = withModel();
    const ace = mount({ dataSource: model.dataSource, getDataSource: () => model.dataSource });
    act(() => ace.type('select * from zeta'));
    expect(rowsOf(ace)).toEqual([]);
    model = withModel({ entities: [{ id: '9', defKey: 'zeta_log' }] });
    expect(rowsOf(ace).map(row => row.caption)).toEqual(['zeta_log']);
  });
});

describe('the toolbar and the empty state', () => {
  test('a project with no connection offers the connection settings', () => {
    mount({ dataSource: { dbConn: [] }, getDataSource: () => ({ dbConn: [] }) });
    expect(editors).toHaveLength(0);
    expect(text()).toContain('這個專案還沒有資料庫連線');
    click('.btn');
    expect(tab.props.openConnSettings).toHaveBeenCalledTimes(1);
  });

  test('the editor is measured again when the tab becomes the active one', () => {
    const ace = mount({ activeKey: 'other' });
    ace.resize.mockClear();
    act(() => {
      ReactDOM.render(<SqlConsole {...tab.props} activeKey='tab'/>, tab.container);
    });
    expect(ace.resize).toHaveBeenCalled();
  });

  test('the row limit chosen goes into the plan, and the key is bound inside the editor', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    expect(ace.state.commands.sqlConsoleRun.bindKey).toEqual({ win: 'Ctrl-Enter', mac: 'Command-Enter' });
    const limit = tab.container.querySelectorAll('select')[2];
    act(() => {
      Simulate.change(limit, { target: { value: '100' } });
    });
    press(ace);
    expect(runs[0].plan.maxRows).toBe(100);
  });
});

