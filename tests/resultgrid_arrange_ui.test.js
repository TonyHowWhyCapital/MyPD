/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { Host, mouseDownOn } from './resultgrid_fake';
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

const columns = [
  { name: 'id', typeName: 'int', jdbcType: 4 },
  { name: 'name', typeName: 'varchar', jdbcType: 12 },
  { name: 'kind', typeName: 'varchar', jdbcType: 12 },
];
// the database's order: ids 3, 1, 2, NULL, 10; kinds x, y, x, y, x
const rows = [
  [3, 'cc', 'x'],
  [1, 'bb', 'y'],
  [2, 'aa', 'x'],
  [null, 'dd', 'y'],
  [10, 'ee', 'x'],
];

let container;
const mount = (props = {}) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<Host columns={columns} rows={rows} cut={null} {...props} />, container);
  });
  return container.querySelector('.chiner-resultgrid');
};
afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
  Copy.mockClear();
});

const heads = () => Array.from(container.querySelectorAll('.chiner-resultgrid-head-cell'));
const names = () => heads().map(h => h.querySelector('.chiner-resultgrid-head-name').textContent);
const marks = () => heads().map(h => h.querySelector('.chiner-gridview-sort').textContent);
const mark = name => heads()[names().indexOf(name)].querySelector('.chiner-gridview-sort');
const headOf = name => heads()[names().indexOf(name)];
const click = el => act(() => Simulate.click(el));
// what is drawn, line by line: the cells sit at an offset from the top and the left
const drawn = () => {
  const lines = {};
  container.querySelectorAll('.chiner-resultgrid-cell').forEach((cell) => {
    const top = parseInt(cell.style.top, 10);
    lines[top] = (lines[top] || [])
      .concat({ left: parseInt(cell.style.left, 10), text: cell.textContent });
  });
  return Object.keys(lines).map(Number).sort((a, b) => a - b)
    .map(top => lines[top].sort((a, b) => a.left - b.left).map(c => c.text));
};
const firstColumn = () => drawn().map(line => line[0]);
const numbers = () => Array.from(container.querySelectorAll('.chiner-resultgrid-number'))
  .map(n => n.textContent).filter(t => t);
const line = (...texts) => texts.join('\t');
const dataTransfer = () => ({ setData: jest.fn(), effectAllowed: '', dropEffect: '' });
const drag = (from, onto) => {
  const transfer = dataTransfer();
  act(() => Simulate.dragStart(headOf(from), { dataTransfer: transfer }));
  act(() => Simulate.dragOver(headOf(onto), { dataTransfer: transfer }));
  act(() => Simulate.drop(headOf(onto), { dataTransfer: transfer }));
  act(() => Simulate.dragEnd(headOf(from), { dataTransfer: transfer }));
};
const width = name => parseInt(headOf(name).style.width, 10);
const press = (root, key) => act(() => {
  Simulate.keyDown(root, { key, ctrlKey: true });
});

describe('sorting the result grid', () => {
  test('shows the rows as the database gave them, with the sort marks unlit', () => {
    mount();
    expect(drawn()).toEqual(rows.map(row => row.map(c => (c === null ? 'NULL' : `${c}`))));
    expect(marks()).toEqual(['⇅', '⇅', '⇅']);
  });

  test('a click on a mark sorts ascending, the next descending, the next gives the rows back', () => {
    mount();
    click(mark('id'));
    expect(firstColumn()).toEqual(['NULL', '1', '2', '3', '10']);
    expect(mark('id').textContent).toBe('▲');
    click(mark('id'));
    expect(firstColumn()).toEqual(['10', '3', '2', '1', 'NULL']);
    expect(mark('id').textContent).toBe('▼');
    click(mark('id'));
    expect(firstColumn()).toEqual(['3', '1', '2', 'NULL', '10']);
    expect(mark('id').textContent).toBe('⇅');
  });

  test('text sorts as the other grids sort it, whatever its case', () => {
    mount({ rows: [[1, 'b', 'x'], [2, 'A', 'x'], [3, 'a10', 'x'], [4, 'a9', 'x']] });
    click(mark('name'));
    expect(drawn().map(cells => cells[1])).toEqual(['A', 'a9', 'a10', 'b']);
  });

  test('several columns sort by the order they were clicked, each mark says its place', () => {
    mount();
    click(mark('kind'));
    click(mark('id'));
    const kindAndId = () => drawn().map(cells => `${cells[2]}${cells[0]}`);
    expect(kindAndId()).toEqual(['x2', 'x3', 'x10', 'yNULL', 'y1']);
    expect(mark('kind').textContent).toBe('▲1');
    expect(mark('id').textContent).toBe('▲2');
    click(mark('id'));
    expect(kindAndId()).toEqual(['x10', 'x3', 'x2', 'y1', 'yNULL']);
    expect(mark('id').textContent).toBe('▼2');
  });

  test('the row numbers stay 1, 2, 3 from the top', () => {
    mount();
    click(mark('id'));
    expect(numbers()).toEqual(['1', '2', '3', '4', '5']);
  });

  test('a selected row is the same record after a sort, wherever it is drawn', () => {
    mount();
    mouseDownOn(container.querySelectorAll('.chiner-resultgrid-number')[1]);
    click(mark('id'));
    const on = Array.from(container.querySelectorAll('.chiner-resultgrid-cell-on')).map(c => c.textContent);
    expect(on).toEqual(['1', 'bb', 'y']);
    const lit = container.querySelector('.chiner-resultgrid-number-on');
    expect(lit.textContent).toBe('2');
  });

  test('a selected cell is the same value after a sort and after the column is moved', () => {
    const root = mount();
    mouseDownOn(Array.from(container.querySelectorAll('.chiner-resultgrid-cell'))
      .find(c => c.textContent === 'bb'));
    click(mark('id'));
    drag('name', 'kind');
    expect(container.querySelector('.chiner-resultgrid-cell-focus').textContent).toBe('bb');
    press(root, 'c');
    expect(Copy.mock.calls[0][0]).toBe('bb');
  });
});

describe('moving a column of the result grid', () => {
  test('a header dragged rightwards lands after the one it is dropped on, and the cells follow', () => {
    mount();
    drag('id', 'kind');
    expect(names()).toEqual(['name', 'kind', 'id']);
    expect(drawn()[0]).toEqual(['cc', 'x', '3']);
  });

  test('dragged leftwards it lands before', () => {
    mount();
    drag('kind', 'id');
    expect(names()).toEqual(['kind', 'id', 'name']);
    expect(drawn()[1]).toEqual(['y', '1', 'bb']);
  });

  test('the heading it would land on shows the side, and the bar goes when it is dropped', () => {
    mount();
    const transfer = dataTransfer();
    act(() => Simulate.dragStart(headOf('name'), { dataTransfer: transfer }));
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: transfer }));
    expect(headOf('kind').className).toContain('drop-after');
    act(() => Simulate.dragOver(headOf('id'), { dataTransfer: transfer }));
    expect(headOf('id').className).toContain('drop-before');
    act(() => Simulate.dragOver(headOf('name'), { dataTransfer: transfer }));
    expect(headOf('name').className).not.toMatch(/drop-/);
    act(() => Simulate.dragLeave(headOf('id'), { relatedTarget: null }));
    expect(headOf('id').className).not.toMatch(/drop-/);
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: transfer }));
    act(() => Simulate.dragEnd(headOf('name'), { dataTransfer: transfer }));
    expect(headOf('kind').className).not.toMatch(/drop-/);
    expect(names()).toEqual(['id', 'name', 'kind']);
  });

  test('a drop that is not of a heading of the grid moves nothing', () => {
    const seen = jest.fn();
    mount({ seen });
    act(() => Simulate.drop(headOf('kind'), { dataTransfer: dataTransfer() }));
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(seen).not.toHaveBeenCalled();
  });

  test('a column keeps its width when it is moved', () => {
    mount();
    const resizer = headOf('name').querySelector('.chiner-resultgrid-resizer');
    act(() => Simulate.mouseDown(resizer, { clientX: 100 }));
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 190, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const wide = width('name');
    expect(wide).toBeGreaterThan(width('kind'));
    drag('name', 'id');
    expect(names()).toEqual(['name', 'id', 'kind']);
    expect(width('name')).toBe(wide);
    const first = Array.from(container.querySelectorAll('.chiner-resultgrid-cell'))
      .filter(c => parseInt(c.style.left, 10) === 0);
    expect(first.every(c => parseInt(c.style.width, 10) === wide)).toBe(true);
  });

  test('a mouse down on the resizer is not the start of a drag, and still resizes', () => {
    const seen = jest.fn();
    mount({ seen });
    const resizer = headOf('id').querySelector('.chiner-resultgrid-resizer');
    const preventDefault = jest.fn();
    act(() => Simulate.mouseDown(resizer, { clientX: 100, preventDefault }));
    expect(preventDefault).toHaveBeenCalled();
    const before = width('id');
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 130, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    expect(width('id')).toBe(before + 30);
    // a browser that starts a drag all the same finds the edge refusing it
    act(() => Simulate.dragStart(resizer, { dataTransfer: dataTransfer() }));
    act(() => Simulate.drop(headOf('kind'), { dataTransfer: dataTransfer() }));
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(seen).not.toHaveBeenCalled();
  });

  test('a drag over the last pixels of the header scrolls the grid sideways, the first ones back', () => {
    mount();
    const head = container.querySelector('.chiner-resultgrid-head');
    head.getBoundingClientRect = () => ({
      left: 100, right: 700, top: 0, bottom: 24, width: 600, height: 24,
    });
    const outer = container.querySelector('.chiner-resultgrid-grid');
    const transfer = dataTransfer();
    act(() => Simulate.dragStart(headOf('id'), { dataTransfer: transfer }));
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: transfer, clientX: 400 }));
    expect(outer.scrollLeft).toBe(0);
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: transfer, clientX: 690 }));
    const once = outer.scrollLeft;
    expect(once).toBeGreaterThan(0);
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: transfer, clientX: 690 }));
    expect(outer.scrollLeft).toBeGreaterThan(once);
    const far = outer.scrollLeft;
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: transfer, clientX: 110 }));
    expect(outer.scrollLeft).toBeLessThan(far);
  });

  test('a heading is not scrolled by a drag that is not of a column', () => {
    mount();
    const head = container.querySelector('.chiner-resultgrid-head');
    head.getBoundingClientRect = () => ({
      left: 100, right: 700, top: 0, bottom: 24, width: 600, height: 24,
    });
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: dataTransfer(), clientX: 690 }));
    expect(container.querySelector('.chiner-resultgrid-grid').scrollLeft).toBe(0);
  });
});

describe('D1: a column lands where the bar was shown', () => {
  const start = (from) => {
    const transfer = dataTransfer();
    act(() => Simulate.dragStart(headOf(from), { dataTransfer: transfer }));
    return transfer;
  };
  const header = () => container.querySelector('.chiner-resultgrid-head');

  test('a drop on the header itself lands by the heading marked last', () => {
    mount();
    const transfer = start('id');
    act(() => Simulate.dragOver(headOf('name'), { dataTransfer: transfer }));
    act(() => Simulate.drop(header(), { dataTransfer: transfer }));
    expect(names()).toEqual(['name', 'id', 'kind']);
  });

  test('a drop on a heading the scroll brought under the pointer, with no dragover yet, lands by the marked one', () => {
    mount();
    const transfer = start('id');
    act(() => Simulate.dragOver(headOf('name'), { dataTransfer: transfer }));
    expect(headOf('name').className).toContain('drop-after');
    act(() => Simulate.drop(headOf('kind'), { dataTransfer: transfer }));
    expect(names()).toEqual(['name', 'id', 'kind']);
  });

  test('the bar stays on the marked heading while the pointer moves inside the header', () => {
    mount();
    const transfer = start('id');
    act(() => Simulate.dragOver(headOf('name'), { dataTransfer: transfer }));
    act(() => Simulate.dragLeave(headOf('name'), { relatedTarget: headOf('kind') }));
    expect(headOf('name').className).toContain('drop-after');
    act(() => Simulate.dragOver(headOf('kind'), { dataTransfer: transfer }));
    expect(headOf('name').className).not.toMatch(/drop-/);
    expect(headOf('kind').className).toContain('drop-after');
  });

  test('with no heading marked a drop lands by the heading under the pointer', () => {
    mount();
    const transfer = start('id');
    act(() => Simulate.drop(headOf('kind'), { dataTransfer: transfer }));
    expect(names()).toEqual(['name', 'kind', 'id']);
  });

  test('over its own heading the bar goes and a drop moves nothing', () => {
    const seen = jest.fn();
    mount({ seen });
    const transfer = start('id');
    act(() => Simulate.dragOver(headOf('name'), { dataTransfer: transfer }));
    act(() => Simulate.dragOver(headOf('id'), { dataTransfer: transfer }));
    expect(headOf('name').className).not.toMatch(/drop-/);
    act(() => Simulate.drop(headOf('id'), { dataTransfer: transfer }));
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(seen).not.toHaveBeenCalled();
  });

  test('the header takes the drag in: a dragenter of a column is canceled, of anything else not', () => {
    mount();
    const outside = jest.fn();
    act(() => Simulate.dragEnter(headOf('kind'), { preventDefault: outside }));
    expect(outside).not.toHaveBeenCalled();
    const transfer = start('id');
    const inside = jest.fn();
    act(() => Simulate.dragEnter(headOf('kind'), { dataTransfer: transfer, preventDefault: inside }));
    expect(inside).toHaveBeenCalled();
  });
});

describe('C3: a column resized while the grid goes', () => {
  test('leaves no listener: moving on sets no state of the grid that is gone', () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    mount();
    const resizer = headOf('name').querySelector('.chiner-resultgrid-resizer');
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

describe('what is copied and handed on follows the view, by the record', () => {
  test('Ctrl+C on a row copies that record\'s cells in the shown column order', () => {
    const root = mount();
    click(mark('id'));
    drag('id', 'kind');
    mouseDownOn(container.querySelectorAll('.chiner-resultgrid-number')[1]);
    press(root, 'c');
    expect(Copy.mock.calls[0][0]).toBe(line('bb', 'y', '1'));
  });

  test('the menu copies all, sorted, under the moved columns', () => {
    mount();
    click(mark('id'));
    drag('id', 'kind');
    act(() => Simulate.contextMenu(container.querySelector('.chiner-resultgrid-cell'), { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .copyAll')));
    expect(Copy.mock.calls[0][0].split('\n')).toEqual([
      line('name', 'kind', 'id'),
      line('dd', 'y', ''),
      line('bb', 'y', '1'),
      line('aa', 'x', '2'),
      line('cc', 'x', '3'),
      line('ee', 'x', '10'),
    ]);
  });

  test('the menu copies a cell as its value and a row in the shown column order', () => {
    mount();
    drag('kind', 'id');
    const cellOf = text => Array.from(container.querySelectorAll('.chiner-resultgrid-cell'))
      .find(c => c.textContent === text);
    act(() => Simulate.contextMenu(cellOf('aa'), { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .copyCell')));
    act(() => Simulate.contextMenu(cellOf('aa'), { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .copyRow')));
    expect(Copy.mock.calls[0][0]).toBe('aa');
    expect(Copy.mock.calls[1][0]).toBe(line('x', '2', 'aa'));
  });

  test('Ctrl+A then Ctrl+C copies all as it is shown', () => {
    const root = mount();
    click(mark('name'));
    click(mark('name'));
    drag('id', 'kind');
    press(root, 'a');
    press(root, 'c');
    expect(Copy.mock.calls[0][0].split('\n')).toEqual([
      line('name', 'kind', 'id'),
      line('ee', 'x', '10'),
      line('dd', 'y', ''),
      line('cc', 'x', '3'),
      line('bb', 'y', '1'),
      line('aa', 'x', '2'),
    ]);
  });

  test('a menu item of the parent gets the record\'s own index after a sort', () => {
    const onRowMenu = jest.fn();
    mount({ rowMenu: [{ key: 'sql', name: 'SQL', icon: 'x' }], onRowMenu });
    click(mark('id'));
    drag('id', 'kind');
    // the record with id 1 is the second line now, and the second record of the result
    act(() => Simulate.contextMenu(container.querySelectorAll('.chiner-resultgrid-number')[1], { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .sql')));
    // the third line is the record with id 2, the third of the result
    const cell = Array.from(container.querySelectorAll('.chiner-resultgrid-cell')).find(c => c.textContent === 'aa');
    act(() => Simulate.contextMenu(cell, { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .sql')));
    expect(onRowMenu.mock.calls).toEqual([['sql', [1]], ['sql', [2]]]);
  });

  test('for the corner it gets every record, in the order they are drawn', () => {
    const onRowMenu = jest.fn();
    mount({ rowMenu: [{ key: 'sql', name: 'SQL', icon: 'x' }], onRowMenu });
    act(() => Simulate.contextMenu(container.querySelector('.chiner-resultgrid-corner'), { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .sql')));
    click(mark('id'));
    act(() => Simulate.contextMenu(container.querySelector('.chiner-resultgrid-corner'), { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .sql')));
    expect(onRowMenu.mock.calls).toEqual([['sql', [0, 1, 2, 3, 4]], ['sql', [3, 1, 2, 0, 4]]]);
  });
});

describe('the best width of a column', () => {
  const wide = [
    { name: 'id', typeName: 'int', jdbcType: 4 },
    { name: 'description', typeName: 'varchar', jdbcType: 12 },
    { name: 'n', typeName: 'varchar', jdbcType: 12 },
  ];
  // the widest text is far below the 200 rows the first widths are measured from
  const many = Array.from({ length: 300 }, (_, r) => [
    r, r === 250 ? 'x'.repeat(30) : 'short', 'a',
  ]);
  const resizerOf = name => headOf(name).querySelector('.chiner-resultgrid-resizer');
  let getContext;
  // a canvas whose text is 10 px a character
  const withCanvas = () => {
    getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => ({ font: '', measureText: text => ({ width: text.length * 10 }) }));
  };
  afterEach(() => getContext && getContext.mockRestore());

  test('a double click on the edge fits the column to its name and the widest of all its rows', () => {
    withCanvas();
    const seen = jest.fn();
    mount({ columns: wide, rows: many, seen });
    const before = ['id', 'n'].map(width);
    act(() => Simulate.doubleClick(resizerOf('description')));
    // 30 characters and the room of a cell
    expect(width('description')).toBe(320);
    expect(['id', 'n'].map(width)).toEqual(before);
    expect(marks()).toEqual(['⇅', '⇅', '⇅']);
    expect(seen).not.toHaveBeenCalled();
  });

  test('a column is fitted down as well as up, and its name has room for the sort mark', () => {
    withCanvas();
    mount({ columns: wide, rows: many });
    act(() => Simulate.doubleClick(resizerOf('description')));
    act(() => Simulate.doubleClick(resizerOf('id')));
    // "id ▼9" is five characters; "n ▼9" is four, below the least a column has
    expect(width('id')).toBe(70);
    act(() => Simulate.doubleClick(resizerOf('n')));
    expect(width('n')).toBe(60);
  });

  test('the width stops at the most a fit gives', () => {
    withCanvas();
    mount({ columns: wide, rows: [[1, 'y'.repeat(200), 'a']] });
    act(() => Simulate.doubleClick(resizerOf('description')));
    expect(width('description')).toBe(600);
  });

  test('a double click does not sort and does not move the column', () => {
    withCanvas();
    mount({ columns: wide, rows: many });
    act(() => Simulate.mouseDown(resizerOf('id'), { clientX: 10 }));
    act(() => Simulate.mouseDown(resizerOf('id'), { clientX: 10 }));
    act(() => { document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    act(() => Simulate.doubleClick(resizerOf('id')));
    expect(marks()).toEqual(['⇅', '⇅', '⇅']);
    expect(names()).toEqual(['id', 'description', 'n']);
  });

  test('a column that was moved is fitted by its own cells', () => {
    withCanvas();
    mount({ columns: wide, rows: many });
    drag('description', 'id');
    drag('id', 'n');
    expect(names()).toEqual(['description', 'n', 'id']);
    ['description', 'n', 'id'].forEach(name => act(() => Simulate.doubleClick(resizerOf(name))));
    expect(['description', 'n', 'id'].map(width)).toEqual([320, 60, 70]);
  });

  test('where there is no canvas the estimate of the first widths stands in', () => {
    getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    mount({ columns: wide, rows: many });
    act(() => Simulate.doubleClick(resizerOf('description')));
    // 30 characters at 7.5 px and the padding of the estimate
    expect(width('description')).toBe(251);
    act(() => Simulate.doubleClick(resizerOf('id')));
    expect(width('id')).toBe(64);
  });

  test('fitAll of the actions the parent was given fits every column, and goes with the grid', () => {
    withCanvas();
    const actions = { current: null };
    mount({ columns: wide, rows: many, actions });
    expect(typeof actions.current.fitAll).toBe('function');
    act(() => actions.current.fitAll());
    expect(['id', 'description', 'n'].map(width)).toEqual([70, 320, 60]);
    ReactDOM.unmountComponentAtNode(container);
    expect(actions.current).toBeNull();
    container.remove();
    container = document.createElement('div');
  });
});
