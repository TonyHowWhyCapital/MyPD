/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import SqlConsole from '../src/app/container/sqlconsole';
import {
  harness, key, mount, outcomeOf, rowsItem, runs, tab,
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

const CTRL_ENTER = { key: 'Enter', ctrlKey: true };
const find = selector => tab.container.querySelector(selector);
const typed = () => {
  const ace = mount();
  act(() => ace.type('SELECT 1'));
  return ace;
};
const finish = (index) => {
  act(() => runs[index].finish(outcomeOf(runs[index].plan, [[rowsItem]])));
};

describe('the run key in the whole tab', () => {
  test('Ctrl+Enter runs wherever in the tab it is pressed', () => {
    typed();
    key(CTRL_ENTER, find('.chiner-sqlconsole-panel'));
    expect(runs).toHaveLength(1);
    finish(0);
    key(CTRL_ENTER, find('.chiner-sqlconsole-catalog-head'));
    expect(runs).toHaveLength(2);
    finish(1);
    key(CTRL_ENTER);
    expect(runs).toHaveLength(3);
  });

  test('F5 runs', () => {
    typed();
    key({ key: 'F5' });
    expect(runs).toHaveLength(1);
  });

  test('a key that is held down runs nothing more, and the browser still gets no say', () => {
    typed();
    const event = key({ ...CTRL_ENTER, repeat: true });
    expect(runs).toHaveLength(0);
    expect(event.defaultPrevented).toBe(true);
  });

  test('a run key is taken, so nothing outside the tab hears it', () => {
    typed();
    const heard = jest.fn();
    document.addEventListener('keydown', heard);
    const event = key(CTRL_ENTER, find('.chiner-sqlconsole-panel'));
    document.removeEventListener('keydown', heard);
    expect(event.defaultPrevented).toBe(true);
    expect(heard).not.toHaveBeenCalled();
  });

  test('other keys run nothing and are left alone', () => {
    typed();
    const plain = key({ key: 'Enter' });
    const shifted = key({ ...CTRL_ENTER, shiftKey: true });
    expect(runs).toHaveLength(0);
    expect(plain.defaultPrevented).toBe(false);
    expect(shifted.defaultPrevented).toBe(false);
  });

  test('a key pressed outside the tab, as in a dialog, runs nothing', () => {
    typed();
    key(CTRL_ENTER, document.body);
    expect(runs).toHaveLength(0);
  });
});

describe('the toolbar above the editor', () => {
  test('is the first thing of the main column, and the Run button names the key', () => {
    typed();
    const main = find('.chiner-sqlconsole-main');
    const toolbar = find('.chiner-sqlconsole-toolbar');
    expect(toolbar.parentNode).toBe(main);
    expect(main.firstChild).toBe(toolbar);
    expect(toolbar.nextSibling).toBe(find('.chiner-sqlconsole-editor'));
    expect(find('.btn').textContent).toContain('Ctrl+Enter');
  });
});

describe('the tab that comes to the front', () => {
  const toFront = () => act(() => {
    ReactDOM.render(<SqlConsole {...tab.props} activeKey='tab'/>, tab.container);
  });

  test('gives the cursor to its editor when nothing holds the focus, so its keys reach it', () => {
    const ace = mount({ activeKey: 'other' });
    expect(ace.focus).not.toHaveBeenCalled();
    toFront();
    expect(ace.focus).toHaveBeenCalledTimes(1);
  });

  test('leaves the focus with a field or a dialog that holds it', () => {
    const ace = mount({ activeKey: 'other' });
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    toFront();
    field.remove();
    expect(ace.focus).not.toHaveBeenCalled();
  });
});
