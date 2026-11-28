/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, Simulate } from 'react-dom/test-utils';
import fs from 'fs';
import os from 'os';
import path from 'path';
import SqlConsole from '../src/app/container/sqlconsole';
import { startRun } from '../src/lib/sqlconsole/run';
import { parseUnitFile } from '../src/lib/sqlconsole/model';
import { SAVE_AFTER } from '../src/app/container/sqlconsole/useDraft';
import { collectUnsaved, settleUnsaved } from '../src/lib/unsaved';

jest.mock('components', () => {
  /* eslint-disable global-require */
  const R = require('react');
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  const editors = [];
  /* eslint-enable global-require */
  const Select = ({ children, value, onChange }) => R.createElement('select', {
    value, onChange, readOnly: true,
  }, children);
  Select.Option = ({ value, children }) => R.createElement('option', { value }, children);
  // a stand-in for ace: text, a selection of offsets, and what the tab does to it
  const makeAce = () => {
    const state = {
      text: '', selection: null, annotations: [], markers: [], commands: {}, id: 0,
    };
    const position = (i) => {
      const before = state.text.slice(0, i);
      return { row: (before.match(/\n/g) || []).length, column: i - (before.lastIndexOf('\n') + 1) };
    };
    const index = ({ row, column }) => state.text.split('\n').slice(0, row)
      .reduce((n, l) => n + l.length + 1, 0) + column;
    const range = (from, to) => ({
      start: position(from),
      end: position(to),
      clone: () => range(from, to),
      setStart(row, column) { this.start = { row, column }; },
      setEnd(row, column) { this.end = { row, column }; },
    });
    return {
      state,
      getValue: () => state.text,
      inMultiSelectMode: false,
      selection: {
        isEmpty: () => !state.selection || state.selection.start === state.selection.end,
        setSelectionRange: (r) => { state.selection = { start: index(r.start), end: index(r.end) }; },
      },
      getSelectionRange: () => (state.selection ? range(state.selection.start, state.selection.end)
        : range(0, 0)),
      session: {
        getTextRange: r => state.text.slice(index(r.start), index(r.end)),
        getLine: row => state.text.split('\n')[row] || '',
        doc: { positionToIndex: index, indexToPosition: position },
        setAnnotations: (a) => { state.annotations = a; },
        clearAnnotations: () => { state.annotations = []; },
        addMarker: (r, cls, type) => {
          state.id += 1;
          state.markers.push({ id: state.id, r, cls, type });
          return state.id;
        },
        removeMarker: (id) => { state.markers = state.markers.filter(m => m.id !== id); },
      },
      commands: { addCommand: (c) => { state.commands[c.name] = c; } },
      on: jest.fn(),
      container: global.document.createElement('div'),
      getCursorPosition: () => position(state.text.length),
      resize: jest.fn(),
      focus: jest.fn(),
      scrollToLine: jest.fn(),
      // what the user does
      select: (from, to) => { state.selection = { start: from, end: to }; },
      type: (text) => { state.text = text; state.selection = null; state.change({ target: { value: text } }); },
    };
  };
  const CodeEditor = ({ value, onChange, onLoad }) => {
    const ace = R.useMemo(() => {
      const made = makeAce();
      made.state.text = value;
      editors.push(made);
      return made;
    }, []);
    ace.state.change = onChange;
    R.useEffect(() => { onLoad(ace); }, []);
    return R.createElement('div', { className: 'fake-ace' });
  };
  return {
    FormatMessage: { string: ({ id, data }) => lookup(id, data) },
    Button: ({ children, onClick, disable }) => R.createElement('button', {
      className: 'btn', disabled: !!disable, onClick: e => !disable && onClick && onClick(e),
    }, children),
    Icon: () => null,
    Select,
    CodeEditor,
    openModal: jest.fn(() => ({ close: jest.fn() })),
    Download: jest.fn(),
    Message: { success: jest.fn(), warring: jest.fn() },
    __editors: editors,
  };
}, { virtual: true });
jest.mock('../src/lib/middle', () => ({
  getUiState: (key, fallback) => fallback,
  setUiState: jest.fn(),
  listDatabases: jest.fn(() => Promise.resolve([])),
  userDataDir: jest.fn(),
}));
jest.mock('../src/lib/sqlconsole/run', () => ({ startRun: jest.fn() }));
jest.mock('../src/lib/listener', () => ({ addDomResize: jest.fn(), removeDomResize: jest.fn() }));
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/components/splitter', () => () => null);
jest.mock('../src/components/resultgrid', () => ({ columns, rows, cut }) => (
  // eslint-disable-next-line global-require
  require('react').createElement('div', { className: 'fake-grid' },
    `grid:${columns.map(c => c.name).join(',')}:${rows.length}:${cut}`)));
jest.mock('../src/app/container/sqlconsole/style/index.less', () => ({}));

// eslint-disable-next-line import/first
import { Message, openModal, __editors as editors } from 'components';
import { openDrafts } from '../src/lib/sqlconsole/drafts';
// eslint-disable-next-line import/first
import { userDataDir } from '../src/lib/middle';

const PASSWORD = 'S3cr3t-pw';
const USER = 'app_user';
const dataSource = {
  profile: { default: { dbConn: 'c1' } },
  dbConn: [{
    defKey: 'c1',
    defName: 'Main',
    type: 'mysql',
    properties: {
      driver_class_name: 'com.mysql.cj.jdbc.Driver',
      url: 'jdbc:mysql://db.example:3306/sales',
      username: USER,
      password: PASSWORD,
    },
  }],
};

let container;
let props;
let runs;
const mount = (extra = {}) => {
  props = {
    draftId: '1',
    tabKey: 'tab',
    activeKey: 'tab',
    dataSource,
    getDataSource: () => dataSource,
    getConfig: () => ({}),
    projectFile: '',
    hasRender: jest.fn(),
    hasDestory: jest.fn(),
    openConnSettings: jest.fn(),
    ...extra,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<SqlConsole {...props}/>, container);
  });
  return editors[editors.length - 1];
};
const unmount = () => act(() => {
  ReactDOM.unmountComponentAtNode(container);
});
const press = (ace) => {
  act(() => {
    ace.state.commands.sqlConsoleRun.exec();
  });
};
const text = () => container.textContent;
const click = (selector, index = 0) => act(() => {
  container.querySelectorAll(selector)[index].click();
});
const clickText = (selector, content) => act(() => {
  Array.from(container.querySelectorAll(selector)).find(e => e.textContent === content).click();
});

let scratch;
beforeEach(() => {
  editors.length = 0;
  runs = [];
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlui-'));
  userDataDir.mockReturnValue(scratch);
  openModal.mockClear();
  startRun.mockReset();
  startRun.mockImplementation((plan, deps) => {
    const run = {
      plan,
      deps,
      cancel: jest.fn(),
      finish: null,
    };
    run.promise = { then: (done) => { run.finish = done; } };
    runs.push(run);
    return run;
  });
});
afterEach(() => {
  container && container.parentNode && ReactDOM.unmountComponentAtNode(container);
  container && container.remove();
  container = null;
});

const outcomeOf = (plan, items, stop = { reason: 'completed' }) => ({
  plan,
  startedAt: 1,
  ms: 7,
  units: plan.units.map((unit, i) => (items[i] ? parseUnitFile(JSON.stringify({
    index: i, ms: 3, cancelled: false, items: items[i],
  }), unit) : null)).filter(u => u),
  stop,
});
const rowsItem = {
  kind: 'rows',
  no: 1,
  columns: [{ name: 'id', typeName: 'INT', jdbcType: 4 }],
  rows: [[1], [2]],
  cut: null,
};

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
    expect(container.querySelector('.btn').textContent).toBe('停止');
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    expect(container.querySelector('.btn').textContent).toBe('執行');
    press(ace);
    expect(startRun).toHaveBeenCalledTimes(2);
  });

  test('Stop cancels the run, and a closing tab cancels it only once more', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    press(ace);
    click('.btn');
    expect(runs[0].cancel).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.btn').textContent).toBe('正在停止…');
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
    const { busyMessage } = props.hasRender.mock.calls[0][0];
    expect(busyMessage()).toBeUndefined();
    act(() => ace.type('SELECT 1'));
    press(ace);
    expect(busyMessage()).toContain('查詢正在執行');
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    expect(busyMessage()).toBeUndefined();
    unmount();
    expect(props.hasDestory).toHaveBeenCalledTimes(1);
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
    expect(container.querySelector('.btn').textContent).toBe('執行');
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
    expect(container.querySelector('.btn').disabled).toBe(true);
  });
});

describe('the response', () => {
  const runScript = (script, items, stop) => {
    const ace = mount();
    act(() => ace.type(script));
    press(ace);
    const { plan } = runs[0];
    return { ace, plan, items, finish: () => act(() => runs[0].finish(outcomeOf(plan, items, stop))) };
  };

  test('a unit that ended shows at once, and the next one is running', () => {
    const { plan } = runScript('SELECT 1;\nSELECT 2;\nSELECT 3;');
    const unit = parseUnitFile(JSON.stringify({
      index: 0, ms: 4, cancelled: false, items: [rowsItem],
    }), plan.units[0]);
    act(() => runs[0].deps.onUnit(unit));
    expect(text()).toContain('正在 Main / sales 執行');
    const rows = container.querySelectorAll('.chiner-sqlconsole-summary-row');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('成功');
    expect(rows[1].textContent).toContain('執行中');
    expect(rows[2].textContent).toContain('等待中');
  });

  test('a finished run shows its summary and opens the first result', () => {
    const { finish } = runScript('SELECT 1;\nSET @a = 1;', [[rowsItem], [{ kind: 'count', count: 5 }]]);
    finish();
    expect(container.querySelector('.fake-grid').textContent).toBe('grid:id:2:null');
    expect(text()).toContain('結果 1');
    clickText('.chiner-sqlconsole-panel-tab', '執行摘要');
    const rows = Array.from(container.querySelectorAll('.chiner-sqlconsole-summary-row'));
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
    expect(container.querySelector('.fake-grid')).toBeNull();
    const rows = Array.from(container.querySelectorAll('.chiner-sqlconsole-summary-row'));
    expect(rows[1].textContent).toContain('失敗');
    expect(rows[1].textContent).toContain('Unknown column x');
  });

  test('a run the database never saw shows the message of the tool', () => {
    const { finish } = runScript('SELECT 1', [], {
      reason: 'refused', error: { code: 'JAVA_NOT_FOUND', message: 'java: command not found' },
    });
    finish();
    expect(container.querySelector('.chiner-sqlconsole-summary-refused')).not.toBeNull();
    expect(text()).toContain('SQL 沒有送到資料庫');
  });

  test('a click on a summary row selects its unit while the text is unchanged', () => {
    const { ace, finish } = runScript('SELECT 1;\nSELECT 2;', [[rowsItem], [{ ...rowsItem, no: 2 }, { kind: 'count', count: 1 }]]);
    finish();
    clickText('.chiner-sqlconsole-panel-tab', '執行摘要');
    click('.chiner-sqlconsole-summary-row', 1);
    expect(ace.state.selection).toEqual({ start: 10, end: 18 });
    act(() => ace.type('SELECT 1;\nSELECT 2; '));
    expect(container.querySelector('.chiner-sqlconsole-summary-row-link')).toBeNull();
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
      ['orders', '訂單 · 資料表'], ['order_items', '資料表'], ['v_orders', '訂單檢視 · 檢視表'],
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
    expect(props.openConnSettings).toHaveBeenCalledTimes(1);
  });

  test('the editor is measured again when the tab becomes the active one', () => {
    const ace = mount({ activeKey: 'other' });
    ace.resize.mockClear();
    act(() => {
      ReactDOM.render(<SqlConsole {...props} activeKey='tab'/>, container);
    });
    expect(ace.resize).toHaveBeenCalled();
  });

  test('the row limit chosen goes into the plan, and the key is bound inside the editor', () => {
    const ace = mount();
    act(() => ace.type('SELECT 1'));
    expect(ace.state.commands.sqlConsoleRun.bindKey).toEqual({ win: 'Ctrl-Enter', mac: 'Command-Enter' });
    const limit = container.querySelectorAll('select')[2];
    act(() => {
      Simulate.change(limit, { target: { value: '100' } });
    });
    press(ace);
    expect(runs[0].plan.maxRows).toBe(100);
  });
});

describe('the draft', () => {
  const file = () => path.join(
    userDataDir(), 'sql_drafts', fs.readdirSync(path.join(userDataDir(), 'sql_drafts'))[0], '1.json');

  test('is written a moment after typing, and at once when the tab goes', () => {
    jest.useFakeTimers();
    try {
      const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
      act(() => ace.type('SELECT 1'));
      expect(fs.existsSync(path.join(userDataDir(), 'sql_drafts'))).toBe(false);
      act(() => { jest.advanceTimersByTime(SAVE_AFTER + 1); });
      expect(JSON.parse(fs.readFileSync(file(), 'utf8')).text).toBe('SELECT 1');
      act(() => ace.type('SELECT 2'));
      unmount();
      expect(JSON.parse(fs.readFileSync(file(), 'utf8')).text).toBe('SELECT 2');
    } finally {
      jest.useRealTimers();
    }
  });

  test('is read when the tab opens', () => {
    const projectFile = path.join(userDataDir(), 'p.pdma.json');
    const ace = mount({ projectFile });
    act(() => ace.type('SELECT 1'));
    unmount();
    const again = mount({ projectFile });
    expect(again.getValue()).toBe('SELECT 1');
    expect(container.querySelectorAll('select')[2].value).toBe('1000');
  });

  test('never holds a password', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    act(() => ace.type('SELECT 1'));
    unmount();
    expect(fs.readFileSync(file(), 'utf8')).not.toContain(PASSWORD);
  });
});

describe('what closing the window would lose', () => {
  // the drafts of projects without a file are shared by every test of this file
  beforeEach(() => {
    const kept = openDrafts('');
    kept.ids().forEach(id => kept.write({ id, text: '' }));
  });

  // as the close guard asks: every source settles first, then says what it holds
  const lost = (leaving) => {
    settleUnsaved();
    return collectUnsaved(leaving);
  };

  test('a query that runs is reported as running, until it ends, for the window and for the project', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    expect(lost('window')).toMatchObject({ running: [], drafts: [] });
    act(() => ace.type('SELECT 1'));
    press(ace);
    expect(lost('window').running).toEqual(['SQL 查詢']);
    expect(lost('project').running).toEqual(['SQL 查詢']);
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    expect(lost('window').running).toEqual([]);
  });

  test('a running query is no longer reported once its tab is gone', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    act(() => ace.type('SELECT 1'));
    press(ace);
    unmount();
    expect(lost('window')).toMatchObject({ running: [], drafts: [] });
  });

  test('text in a project without a file is reported when the window goes, also after its tab is gone, and not when the project closes', () => {
    const ace = mount({ projectFile: '', draftId: '41' });
    expect(lost('window').drafts).toEqual([]);
    act(() => ace.type('SELECT 1'));
    expect(lost('window').drafts).toEqual(['SQL 查詢']);
    expect(lost('project').drafts).toEqual([]);
    unmount();
    expect(lost('window').drafts).toEqual(['SQL 查詢']);
    expect(lost('project').drafts).toEqual([]);
    // the text comes back in the next tab of that number; emptied, nothing is left to lose
    const again = mount({ projectFile: '', draftId: '41' });
    expect(again.getValue()).toBe('SELECT 1');
    act(() => again.type('   '));
    expect(lost('window').drafts).toEqual([]);
  });

  test('text in a project that has a file is safe: nothing is reported', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    act(() => ace.type('SELECT 1'));
    expect(lost('window')).toMatchObject({ running: [], drafts: [] });
  });
});
