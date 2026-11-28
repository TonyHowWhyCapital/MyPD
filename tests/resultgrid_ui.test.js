/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { Host, mouseDownOn } from './resultgrid_fake';
import { Copy } from '../src/lib/event_tool';
import * as cellsLib from '../src/lib/sqlconsole/cells';

jest.mock('components', () => {
  /* eslint-disable global-require */
  const R = require('react');
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  /* eslint-enable global-require */
  return {
    FormatMessage: { string: ({ id, data }) => lookup(id, data) },
    ContextMenu: ({ menus, position, menuClick }) => (position ? R.createElement('ul', { className: 'menu' },
      menus.map(m => R.createElement('li', { key: m.key, className: m.key, onClick: e => menuClick(e, m) }, m.name))) : null),
  };
}, { virtual: true });
jest.mock('react-virtualized-auto-sizer', () => ({ children }) => children({ width: 800, height: 400 }));
jest.mock('../src/components/resultgrid/style/index.less', () => ({}));
jest.mock('../src/components/gridview/style/index.less', () => ({}));
// the sort mark reads its text through the real FormatMessage, which wants a config
jest.mock('../src/components/formatmessage', () => ({
  __esModule: true,
  // eslint-disable-next-line global-require
  default: require('./sqlconsole_components_fake').componentsMock().FormatMessage,
}));
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));

const ROWS = 10000;
const COLUMNS = 50;
const columns = Array.from({ length: COLUMNS }, (_, c) => ({
  name: `c${c}`, typeName: c === 0 ? 'int' : 'varchar', jdbcType: c === 0 ? 4 : 12,
}));
const rows = Array.from({ length: ROWS }, (_, r) => columns.map((c, i) => (i === 0 ? r : `r${r}c${i}`)));

let container;
const mount = (props = {}) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<Host columns={columns} rows={rows} cut={null} {...props} />, container);
  });
  return container.querySelector('.chiner-resultgrid');
};
const cells = () => Array.from(container.querySelectorAll('.chiner-resultgrid-cell'));
const cellOf = text => cells().find(c => c.textContent === text);
const press = (root, key, extra = {}) => act(() => {
  Simulate.keyDown(root, { key, ctrlKey: true, ...extra });
});

afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
  Copy.mockClear();
});

describe('the result grid', () => {
  test('10000 rows by 50 columns draw only the cells in view', () => {
    mount();
    const drawn = cells();
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(1000);
    expect(cellOf('r0c1')).toBeDefined();
    expect(cellOf('r9999c1')).toBeUndefined();
    expect(container.querySelectorAll('.chiner-resultgrid-number').length).toBeLessThan(100);
  });

  test('a selected cell is copied by Ctrl+C on the grid', () => {
    const root = mount();
    mouseDownOn(cellOf('r2c1'));
    expect(cellOf('r2c1').className).toContain('chiner-resultgrid-cell-on');
    press(root, 'c');
    expect(Copy).toHaveBeenCalledTimes(1);
    expect(Copy.mock.calls[0][0]).toBe('r2c1');
  });

  test('a key pressed outside the grid copies nothing', () => {
    const root = mount();
    mouseDownOn(cellOf('r2c1'));
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true }));
    });
    expect(Copy).not.toHaveBeenCalled();
    press(root, 'c', { ctrlKey: false, metaKey: true });
    expect(Copy).toHaveBeenCalledTimes(1);
  });

  test('copy with nothing selected copies nothing', () => {
    const root = mount();
    press(root, 'c');
    expect(Copy).not.toHaveBeenCalled();
  });

  test('a row picked at the gutter is copied as one line of tab separated cells', () => {
    const root = mount();
    mouseDownOn(container.querySelectorAll('.chiner-resultgrid-number')[3]);
    press(root, 'c');
    const line = Copy.mock.calls[0][0];
    expect(line.startsWith('3\tr3c1\tr3c2\t')).toBe(true);
    expect(line.split('\t')).toHaveLength(COLUMNS);
  });

  test('Ctrl+A then Ctrl+C copies the header line and every row', () => {
    const root = mount();
    press(root, 'a');
    press(root, 'c');
    const lines = Copy.mock.calls[0][0].split('\n');
    expect(lines).toHaveLength(ROWS + 1);
    expect(lines[0].startsWith('c0\tc1\tc2\t')).toBe(true);
    expect(lines[ROWS]).toBe(rows[ROWS - 1].join('\t'));
  });

  test('the context menu copies the cell, its row, or all with headers', () => {
    mount();
    act(() => Simulate.contextMenu(cellOf('r1c2'), { clientX: 10, clientY: 10 }));
    act(() => Simulate.click(container.querySelector('.menu .copyCell')));
    act(() => Simulate.contextMenu(cellOf('r1c2'), { clientX: 10, clientY: 10 }));
    act(() => Simulate.click(container.querySelector('.menu .copyRow')));
    act(() => Simulate.contextMenu(cellOf('r1c2'), { clientX: 10, clientY: 10 }));
    act(() => Simulate.click(container.querySelector('.menu .copyAll')));
    expect(Copy.mock.calls[0][0]).toBe('r1c2');
    expect(Copy.mock.calls[1][0]).toBe(rows[1].join('\t'));
    expect(Copy.mock.calls[2][0].split('\n')).toHaveLength(ROWS + 1);
  });

  test('the menu offers the export only when the parent handles it', () => {
    mount();
    act(() => Simulate.contextMenu(cellOf('r0c1'), { clientX: 1, clientY: 1 }));
    expect(container.querySelector('.menu .csv')).toBeNull();
    ReactDOM.unmountComponentAtNode(container);
    const onExport = jest.fn();
    mount({ onExport });
    act(() => Simulate.contextMenu(cellOf('r0c1'), { clientX: 1, clientY: 1 }));
    act(() => Simulate.click(container.querySelector('.menu .xlsx')));
    expect(onExport).toHaveBeenCalledWith('xlsx');
  });

  test('NULL is dim, numbers sit on the right, a clipped value says how long it is', () => {
    mount({
      columns: [{ name: 'id', typeName: 'int', jdbcType: 4 }, { name: 't', typeName: 'text', jdbcType: 12 }],
      rows: [[7, null], [8, { clipped: 'abc', length: 40000, binary: false }]],
    });
    const nil = cellOf('NULL');
    expect(nil.className).toContain('chiner-resultgrid-cell-null');
    expect(cellOf('7').style.textAlign).toBe('right');
    const clipped = cellOf('abc…');
    expect(clipped.title).toContain('abc');
    expect(clipped.title).toContain('40000');
  });

  test('a column is dragged wider from its header edge', () => {
    mount();
    const head = container.querySelector('.chiner-resultgrid-head-cell');
    const before = parseInt(head.style.width, 10);
    act(() => Simulate.mouseDown(head.querySelector('.chiner-resultgrid-resizer'), { clientX: 100 }));
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    expect(parseInt(container.querySelector('.chiner-resultgrid-head-cell').style.width, 10))
      .toBe(before + 60);
  });

  test('a result cut at the row limit says so', () => {
    mount({ cut: 'rows' });
    expect(container.querySelector('.chiner-resultgrid-cut').textContent).toContain('10000');
  });
});

describe('C4, C5: what is drawn again', () => {
  let drawn;
  beforeEach(() => {
    drawn = jest.spyOn(cellsLib, 'displayCell');
  });
  afterEach(() => drawn.mockRestore());

  test('C4: on mount each cell in view is drawn once', () => {
    mount();
    expect(drawn.mock.calls.length).toBe(cells().length);
  });

  test('C5: a right click inside the selection opens the menu and draws no cell again', () => {
    mount();
    mouseDownOn(cellOf('r2c1'));
    drawn.mockClear();
    act(() => Simulate.contextMenu(cellOf('r2c1'), { clientX: 5, clientY: 5 }));
    expect(container.querySelector('.menu')).not.toBeNull();
    expect(drawn).not.toHaveBeenCalled();
  });
});

describe('C3: a column resized while the grid goes', () => {
  test('leaves no listener: moving on sets no state of the grid that is gone', () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    mount();
    const resizer = container.querySelector('.chiner-resultgrid-head-cell .chiner-resultgrid-resizer');
    act(() => Simulate.mouseDown(resizer, { clientX: 100 }));
    act(() => {
      ReactDOM.unmountComponentAtNode(container);
    });
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 190, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
