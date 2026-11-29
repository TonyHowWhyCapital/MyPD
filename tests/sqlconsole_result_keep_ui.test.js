/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import ResultPanel from '../src/app/container/sqlconsole/ResultPanel';
import { Copy } from '../src/lib/event_tool';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(), { virtual: true });
jest.mock('../src/components/formatmessage', () => ({
  __esModule: true,
  default: require('./sqlconsole_components_fake').componentsMock().FormatMessage,
}));
/* eslint-enable global-require */
jest.mock('react-virtualized-auto-sizer', () => ({ children }) => children({ width: 800, height: 400 }));
jest.mock('../src/components/resultgrid/style/index.less', () => ({}));
jest.mock('../src/components/gridview/style/index.less', () => ({}));
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/app/container/sqlconsole/useRowMenu', () => ({
  __esModule: true,
  default: () => ({ rowMenu: [], onRowMenu: () => {} }),
}));

const columns = [
  { name: 'id', typeName: 'int', jdbcType: 4 },
  { name: 'name', typeName: 'varchar', jdbcType: 12 },
];
const many = Array.from({ length: 300 }, (_, r) => [r, `n${r}`]);
const set = (no, data) => ({
  kind: 'rows', no, columns, rows: data, cut: null,
});
const stateOf = startedAt => ({
  phase: 'idle',
  last: {
    plan: {
      units: [{ sql: 'SELECT 1', start: 0 }], text: '', dialect: 'mssql', conn: { name: 'c', database: 'd' },
    },
    startedAt,
    ms: 5,
    stop: { reason: 'completed' },
    units: [{ index: 0, items: [set(1, many), set(2, many.slice(0, 2))] }],
  },
});

let container;
const show = state => act(() => {
  ReactDOM.render(<ResultPanel
    state={state}
    canSelect={false}
    onSelect={() => {}}
    catalogRef={{ current: null }}
  />, container);
});
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
  Copy.mockClear();
});

const tab = text => Array.from(container.querySelectorAll('.chiner-sqlconsole-panel-tab'))
  .find(el => el.textContent === text);
const click = el => act(() => Simulate.click(el));
const grid = () => container.querySelector('.chiner-resultgrid');
const cellOf = text => Array.from(container.querySelectorAll('.chiner-resultgrid-cell'))
  .find(c => c.textContent === text);
const picked = () => Array.from(container.querySelectorAll('.chiner-resultgrid-cell-on'))
  .map(c => c.textContent).sort();
const numbers = () => Array.from(container.querySelectorAll('.chiner-resultgrid-number'))
  .map(n => n.textContent);
const press = (el, modes = {}) => act(() => Simulate.mouseDown(el, { button: 0, ...modes }));
// the grid scrolled as a wheel scrolls it: react-window reads where its box is
const scrollTo = (left, top) => {
  const outer = container.querySelector('.chiner-resultgrid-grid');
  Object.defineProperty(outer, 'scrollHeight', { value: 300 * 24, configurable: true });
  Object.defineProperty(outer, 'scrollWidth', { value: 4000, configurable: true });
  Object.defineProperty(outer, 'clientHeight', { value: 376, configurable: true });
  Object.defineProperty(outer, 'clientWidth', { value: 700, configurable: true });
  outer.scrollLeft = left;
  outer.scrollTop = top;
  act(() => Simulate.scroll(outer));
};

describe('U6: a result keeps its selection and its scroll position while another tab is shown', () => {
  test.each(['執行摘要', '結果 2'])('the same cells are selected after %s, and Ctrl+C copies them at once', (other) => {
    show(stateOf(1));
    press(cellOf('n1'));
    press(cellOf('n3'), { shiftKey: true });
    expect(picked()).toEqual(['n1', 'n2', 'n3']);
    click(tab(other));
    expect(picked()).not.toEqual(['n1', 'n2', 'n3']);
    click(tab('結果 1'));
    expect(picked()).toEqual(['n1', 'n2', 'n3']);
    expect(document.activeElement).toBe(grid());
    act(() => Simulate.keyDown(document.activeElement, { key: 'c', ctrlKey: true }));
    expect(Copy.mock.calls.map(call => call[0])).toEqual([['n1', 'n2', 'n3'].join('\n')]);
  });

  test('the grid, its row numbers and its header start where they were left', () => {
    show(stateOf(1));
    expect(numbers()).toContain('1');
    scrollTo(120, 2400);
    expect(numbers()).toContain('101');
    click(tab('執行摘要'));
    click(tab('結果 1'));
    expect(numbers()).toContain('101');
    expect(numbers()).not.toContain('1');
    expect(cellOf('n100')).toBeTruthy();
    expect(container.querySelector('.chiner-resultgrid-head').scrollLeft).toBe(120);
  });

  test('a new run starts with nothing selected and leaves the focus where it was', () => {
    const editor = document.createElement('textarea');
    document.body.appendChild(editor);
    show(stateOf(1));
    press(cellOf('n1'));
    scrollTo(0, 2400);
    editor.focus();
    show(stateOf(2));
    expect(picked()).toEqual([]);
    expect(numbers()).toContain('1');
    expect(document.activeElement).toBe(editor);
    editor.remove();
  });

  test('the first showing of a result does not take the focus', () => {
    const editor = document.createElement('textarea');
    document.body.appendChild(editor);
    editor.focus();
    show(stateOf(1));
    click(tab('結果 2'));
    expect(document.activeElement).toBe(editor);
    editor.remove();
  });
});
