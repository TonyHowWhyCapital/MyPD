/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils';
import {
  harness, key, mount, outcomeOf, rowsItem, runs, tab, unmount,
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

describe('the run key when nothing holds the focus', () => {
  // jsdom lays nothing out: the tab is given a size here, and `over` says what stands at its middle
  const shown = (over) => {
    const root = tab.container.firstChild;
    root.getBoundingClientRect = () => ({
      left: 0, top: 0, width: 800, height: 600,
    });
    document.elementFromPoint = () => over(root);
    return root;
  };
  const outside = (tag) => {
    const element = document.createElement(tag);
    document.body.appendChild(element);
    return element;
  };
  afterEach(() => {
    delete document.elementFromPoint;
  });

  test('runs the tab that is in front', () => {
    typed();
    shown(root => root.querySelector('.chiner-sqlconsole-panel'));
    const event = key(CTRL_ENTER, document.body);
    expect(runs).toHaveLength(1);
    expect(event.defaultPrevented).toBe(true);
  });

  test('runs nothing while a dialog lies over the tab', () => {
    typed();
    const dialog = outside('div');
    shown(() => dialog);
    const event = key(CTRL_ENTER, document.body);
    dialog.remove();
    expect(runs).toHaveLength(0);
    expect(event.defaultPrevented).toBe(false);
  });

  test('runs nothing for a tab that is not in front, which has no size', () => {
    typed();
    document.elementFromPoint = () => tab.container.firstChild;
    const event = key(CTRL_ENTER, document.body);
    expect(runs).toHaveLength(0);
    expect(event.defaultPrevented).toBe(false);
  });

  test('runs nothing when the key is pressed in a field outside the tab', () => {
    typed();
    shown(root => root);
    const field = outside('input');
    const event = key(CTRL_ENTER, field);
    field.remove();
    expect(runs).toHaveLength(0);
    expect(event.defaultPrevented).toBe(false);
  });

  test('a tab that was closed takes no key any more', () => {
    typed();
    const root = shown(element => element);
    unmount();
    const event = key(CTRL_ENTER, document.body);
    expect(event.defaultPrevented).toBe(false);
    expect(root.isConnected).toBe(false);
  });
});
