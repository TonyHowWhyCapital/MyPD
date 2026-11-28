// What the jsdom tests of the whole query tab share: one connection, a tab to mount, a run
// started by `startRun` that the test finishes by hand, and the moves of a user. A test file
// mocks the modules named in its own head (components, middle, run, listener, ...), then
// calls `harness()` once at its top level. Not a test: jest reads only *.test.js.
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { __editors as editors, openModal } from 'components';
import SqlConsole from '../src/app/container/sqlconsole';
import { startRun } from '../src/lib/sqlconsole/run';
import { parseUnitFile } from '../src/lib/sqlconsole/model';
import { userDataDir } from '../src/lib/middle';
import { forgetViews } from '../src/lib/sqlconsole/catalog/memo';
import { resetCatalogs } from '../src/lib/sqlconsole/catalog/store';

export const PASSWORD = 'S3cr3t-pw';
export const USER = 'app_user';
export const dataSource = {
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

/** The tab mounted now: its container, its props, and the ace stand-ins it made. */
export const tab = { container: null, props: null };
/** Every run `startRun` was asked for, in order. Emptied before each test. */
export const runs = [];

export const mount = (extra = {}) => {
  tab.props = {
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
  tab.container = document.createElement('div');
  document.body.appendChild(tab.container);
  act(() => {
    ReactDOM.render(<SqlConsole {...tab.props}/>, tab.container);
  });
  return editors[editors.length - 1];
};
/**
 * Query tabs of one project side by side, as the shell keeps them: `list` [{draftId, tabKey}],
 * the one of `activeKey` in front. Called again, it renders the tabs anew: a tab left out is
 * closed, one not there before is opened. -> the ace stand-in of each tab, by its tabKey.
 * The element of one tab is `[data-tab="<tabKey>"]`.
 */
export const mountTabs = (list, activeKey, extra = {}) => {
  if (!tab.container) {
    tab.container = document.createElement('div');
    document.body.appendChild(tab.container);
    tab.aces = {};
  }
  const before = editors.length;
  const opened = list.filter(t => !tab.aces[t.tabKey]);
  act(() => {
    ReactDOM.render(<div>{list.map(t => <div key={t.tabKey} data-tab={t.tabKey}>
      <SqlConsole
        activeKey={activeKey}
        dataSource={dataSource}
        getDataSource={() => dataSource}
        getConfig={() => ({})}
        projectFile=''
        hasRender={jest.fn()}
        hasDestory={jest.fn()}
        openConnSettings={jest.fn()}
        {...extra}
        draftId={t.draftId}
        tabKey={t.tabKey}
      />
    </div>)}</div>, tab.container);
  });
  const shown = list.map(t => t.tabKey);
  Object.keys(tab.aces).filter(k => !shown.includes(k)).forEach((k) => { delete tab.aces[k]; });
  opened.forEach((t, i) => { tab.aces[t.tabKey] = editors[before + i]; });
  return tab.aces;
};
export const unmount = () => act(() => {
  ReactDOM.unmountComponentAtNode(tab.container);
});
/** Dispatches a keydown on `target` (default: the tab's root) and returns the event. */
export const key = (init, target = tab.container.firstChild) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
};
/** Presses the run key as a user does, inside the tab. */
export const press = () => key({ key: 'Enter', ctrlKey: true });
export const text = () => tab.container.textContent;
export const click = (selector, index = 0) => act(() => {
  tab.container.querySelectorAll(selector)[index].click();
});
export const clickText = (selector, content) => act(() => {
  Array.from(tab.container.querySelectorAll(selector)).find(e => e.textContent === content).click();
});

/** Registers the hooks every file needs: fresh editors, a scratch directory, `startRun` faked. */
export const harness = () => {
  beforeEach(() => {
    editors.length = 0;
    runs.length = 0;
    userDataDir.mockReturnValue(fs.mkdtempSync(path.join(os.tmpdir(), 'sqlui-')));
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
    tab.container && tab.container.parentNode && ReactDOM.unmountComponentAtNode(tab.container);
    tab.container && tab.container.remove();
    tab.container = null;
    resetCatalogs();
    forgetViews();
  });
};

export const outcomeOf = (plan, items, stop = { reason: 'completed' }) => ({
  plan,
  startedAt: 1,
  ms: 7,
  units: plan.units.map((unit, i) => (items[i] ? parseUnitFile(JSON.stringify({
    index: i, ms: 3, cancelled: false, items: items[i],
  }), unit) : null)).filter(u => u),
  stop,
});
export const rowsItem = {
  kind: 'rows',
  no: 1,
  columns: [{ name: 'id', typeName: 'INT', jdbcType: 4 }],
  rows: [[1], [2]],
  cut: null,
};
