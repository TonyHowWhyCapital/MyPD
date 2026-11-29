/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { Download } from 'components';
import ResultView from '../src/app/container/sqlconsole/ResultView';
import ResultPanel from '../src/app/container/sqlconsole/ResultPanel';
import { Copy } from '../src/lib/event_tool';
import { toCsv, toXlsx } from '../src/lib/grid_export';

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
// the files are not made here: the matrix they would be made from is what is asked
jest.mock('../src/lib/grid_export', () => ({
  toCsv: jest.fn(() => 'csv'),
  toXlsx: jest.fn(() => 'xlsx'),
}));
const mockOnRowMenu = jest.fn();
const mockUseRowMenu = jest.fn(() => ({
  rowMenu: [{ key: 'sql', name: 'SQL', icon: 'x' }],
  onRowMenu: mockOnRowMenu,
}));
jest.mock('../src/app/container/sqlconsole/useRowMenu', () => ({
  __esModule: true,
  default: (...args) => mockUseRowMenu(...args),
}));

const columns = [
  { name: 'id', typeName: 'int', jdbcType: 4 },
  { name: 'name', typeName: 'varchar', jdbcType: 12 },
  { name: 'kind', typeName: 'varchar', jdbcType: 12 },
];
const rows = [
  [3, 'cc', 'x'],
  [1, 'bb', 'y'],
  [2, 'aa', 'x'],
  [null, 'dd', 'y'],
  [10, 'ee', 'x'],
];
const item = {
  no: 1, columns, rows, cut: null,
};

let container;
const mount = (extra = {}) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<ResultView
      item={item}
      plan={{}}
      unit={0}
      at={0}
      count={1}
      catalogRef={{ current: null }}
      {...extra}
    />, container);
  });
};
afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
  [Copy, Download, toCsv, toXlsx, mockOnRowMenu, mockUseRowMenu].forEach(f => f.mockClear());
});

const heads = () => Array.from(container.querySelectorAll('.chiner-resultgrid-head-cell'));
const names = () => heads().map(h => h.querySelector('.chiner-resultgrid-head-name').textContent);
const mark = name => heads()[names().indexOf(name)].querySelector('.chiner-gridview-sort');
const click = el => act(() => Simulate.click(el));
const barItem = text => Array.from(container.querySelectorAll('.chiner-sqlconsole-result-bar button, .chiner-sqlconsole-result-bar a'))
  .find(el => el.textContent.includes(text));
const hasLink = text => !!barItem(text);
const dataTransfer = () => ({ setData: jest.fn() });
const drag = (from, onto) => {
  const transfer = dataTransfer();
  const head = name => heads()[names().indexOf(name)];
  act(() => Simulate.dragStart(head(from), { dataTransfer: transfer }));
  act(() => Simulate.dragOver(head(onto), { dataTransfer: transfer }));
  act(() => Simulate.drop(head(onto), { dataTransfer: transfer }));
};
const drawnFirstColumn = () => {
  const lines = {};
  container.querySelectorAll('.chiner-resultgrid-cell').forEach((cell) => {
    if (parseInt(cell.style.left, 10) === 0) {
      lines[parseInt(cell.style.top, 10)] = cell.textContent;
    }
  });
  return Object.keys(lines).map(Number).sort((a, b) => a - b).map(top => lines[top]);
};

// id sorted ascending and moved after kind
const arrange = () => {
  click(mark('id'));
  drag('id', 'kind');
};
const SHOWN = [
  ['name', 'kind', 'id'],
  ['dd', 'y', ''],
  ['bb', 'y', 1],
  ['aa', 'x', 2],
  ['cc', 'x', 3],
  ['ee', 'x', 10],
];

describe('a result with its sort and its moved columns', () => {
  test('exports as CSV the rows sorted, under the columns in the shown order', () => {
    mount();
    arrange();
    click(barItem('匯出 CSV'));
    expect(toCsv).toHaveBeenCalledWith(SHOWN);
    expect(Download).toHaveBeenCalledWith(['csv'], 'text/csv;charset=utf-8', '查詢結果 1.csv');
  });

  test('exports as XLSX the same, and the menu of the grid does the same as the buttons', () => {
    mount();
    arrange();
    click(barItem('匯出 XLSX'));
    expect(toXlsx.mock.calls[0][0]).toEqual(SHOWN);
    act(() => Simulate.contextMenu(container.querySelector('.chiner-resultgrid-cell'), { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .csv')));
    expect(toCsv).toHaveBeenCalledWith(SHOWN);
  });

  test('copies all as it is shown', () => {
    mount();
    arrange();
    click(barItem('複製全部'));
    expect(Copy.mock.calls[0][0].split('\n')).toEqual([
      'name\tkind\tid', 'dd\ty\tNULL', 'bb\ty\t1', 'aa\tx\t2', 'cc\tx\t3', 'ee\tx\t10',
    ]);
  });

  test('an untouched result exports in the order the database gave', () => {
    mount();
    click(barItem('匯出 CSV'));
    expect(toCsv).toHaveBeenCalledWith([
      ['id', 'name', 'kind'], [3, 'cc', 'x'], [1, 'bb', 'y'], [2, 'aa', 'x'], ['', 'dd', 'y'], [10, 'ee', 'x'],
    ]);
  });

  test('the links to clear the sort and to restore the columns are there only when they undo something', () => {
    mount();
    expect(hasLink('最適欄寬')).toBe(true);
    expect(hasLink('清除排序')).toBe(false);
    expect(hasLink('還原欄位')).toBe(false);
    click(mark('id'));
    expect(hasLink('清除排序')).toBe(true);
    expect(hasLink('還原欄位')).toBe(false);
    drag('id', 'kind');
    expect(hasLink('還原欄位')).toBe(true);
  });

  test('clearing the sort gives the rows back and leaves the columns where they are', () => {
    mount();
    arrange();
    click(barItem('清除排序'));
    expect(drawnFirstColumn()).toEqual(['cc', 'bb', 'aa', 'dd', 'ee']);
    expect(names()).toEqual(['name', 'kind', 'id']);
    expect(hasLink('清除排序')).toBe(false);
    expect(hasLink('還原欄位')).toBe(true);
  });

  test('restoring the columns puts them back and leaves the sort', () => {
    mount();
    arrange();
    click(barItem('還原欄位'));
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(drawnFirstColumn()).toEqual(['NULL', '1', '2', '3', '10']);
    expect(hasLink('還原欄位')).toBe(false);
    expect(hasLink('清除排序')).toBe(true);
  });

  test('a column moved and moved back is not a moved view', () => {
    mount();
    drag('id', 'kind');
    expect(names()).toEqual(['name', 'kind', 'id']);
    drag('id', 'name');
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(hasLink('還原欄位')).toBe(false);
  });

  test('the best width link fits every column', () => {
    const spy = jest.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => ({ font: '', measureText: text => ({ width: text.length * 10 }) }));
    mount();
    click(barItem('最適欄寬'));
    // name: "name ▼9" is 7 characters, the room of a cell on top; id: "id ▼9" 5; kind: "kind ▼9" 7
    expect(heads().map(h => parseInt(h.style.width, 10))).toEqual([70, 90, 90]);
    spy.mockRestore();
  });

  test('shown again after another tab of the panel, it is as it was left: sort, columns, widths', () => {
    const left = {};
    const onKeep = (no, patch) => Object.assign(left, { no }, patch);
    mount({ onKeep });
    arrange();
    const edge = heads()[names().indexOf('name')].querySelector('.chiner-resultgrid-resizer');
    act(() => Simulate.mouseDown(edge, { clientX: 100 }));
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 190 }));
      document.dispatchEvent(new MouseEvent('mouseup'));
    });
    const widths = heads().map(h => h.style.width);
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    expect(left.no).toBe(1);
    mount({ kept: { view: left.view, widths: left.widths }, onKeep });
    expect(names()).toEqual(['name', 'kind', 'id']);
    expect(drawnFirstColumn()).toEqual(['dd', 'bb', 'aa', 'cc', 'ee']);
    expect(mark('id').textContent).toBe('▲');
    expect(heads().map(h => h.style.width)).toEqual(widths);
    expect(hasLink('清除排序')).toBe(true);
    expect(hasLink('還原欄位')).toBe(true);
  });

  test('with nothing kept a result starts plain', () => {
    mount({ kept: undefined, onKeep: () => {} });
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(drawnFirstColumn()).toEqual(['3', '1', '2', 'NULL', '10']);
  });

  test('the copy as SQL path gets the result as the database gave it, and the record picked', () => {
    mount();
    arrange();
    // the second line is the record with id 1, the second of the result
    act(() => Simulate.contextMenu(container.querySelectorAll('.chiner-resultgrid-number')[1], { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .sql')));
    expect(mockOnRowMenu).toHaveBeenCalledWith('sql', [1]);
    act(() => Simulate.contextMenu(container.querySelector('.chiner-resultgrid-corner'), { clientX: 5, clientY: 5 }));
    act(() => Simulate.click(container.querySelector('.fake-menu .sql')));
    expect(mockOnRowMenu).toHaveBeenLastCalledWith('sql', [3, 1, 2, 0, 4]);
    const given = mockUseRowMenu.mock.calls[mockUseRowMenu.mock.calls.length - 1][0].item;
    expect(given).toBe(item);
    expect(given.columns.map(c => c.name)).toEqual(['id', 'name', 'kind']);
    expect(given.rows[0]).toEqual([3, 'cc', 'x']);
  });
});

describe('the results of one run in the panel', () => {
  const set = (no, data) => ({
    kind: 'rows', no, columns, rows: data, cut: null,
  });
  const stateOf = startedAt => ({
    phase: 'idle',
    last: {
      plan: { units: [{}], text: '', dialect: 'mssql' },
      startedAt,
      ms: 5,
      stop: { reason: 'completed' },
      units: [{ index: 0, items: [set(1, rows), set(2, rows.slice(0, 2))] }],
    },
  });
  const show = state => act(() => {
    ReactDOM.render(<ResultPanel
      state={state}
      canSelect={false}
      onSelect={() => {}}
      catalogRef={{ current: null }}
    />, container);
  });
  const tab = text => Array.from(container.querySelectorAll('.chiner-sqlconsole-panel-tab'))
    .find(el => el.textContent === text);

  test('a result left for another one is as it was when it is shown again; a new run starts plain', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    show(stateOf(1));
    arrange();
    click(tab('結果 2'));
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(drawnFirstColumn()).toEqual(['3', '1']);
    click(tab('結果 1'));
    expect(names()).toEqual(['name', 'kind', 'id']);
    expect(drawnFirstColumn()).toEqual(['dd', 'bb', 'aa', 'cc', 'ee']);
    expect(mark('id').textContent).toBe('▲');
    show(stateOf(2));
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(drawnFirstColumn()).toEqual(['3', '1', '2', 'NULL', '10']);
  });
});

describe('D3: the bar links leave the focus on the grid', () => {
  const cellOf = text => Array.from(container.querySelectorAll('.chiner-resultgrid-cell'))
    .find(c => c.textContent === text);
  // a real mousedown, whose default the browser would act on by moving the focus
  const mouseDown = (el) => {
    const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      el.dispatchEvent(e);
    });
    return e;
  };

  test.each(['最適欄寬', '清除排序', '還原欄位'])('%s takes no focus, and Ctrl+C then copies the selection', (text) => {
    mount();
    arrange();
    const grid = container.querySelector('.chiner-resultgrid');
    grid.focus();
    act(() => Simulate.mouseDown(cellOf('bb'), { button: 0 }));
    expect(mouseDown(barItem(text)).defaultPrevented).toBe(true);
    click(barItem(text));
    expect(document.activeElement).toBe(grid);
    act(() => Simulate.keyDown(document.activeElement, { key: 'c', ctrlKey: true }));
    expect(Copy).toHaveBeenCalledTimes(1);
    expect(Copy.mock.calls[0][0]).toBe('bb');
  });
});

describe('U9: the best width link', () => {
  test('says it fits every column', () => {
    mount();
    expect(barItem('最適欄寬').title).toBe('把每一欄設成最適欄寬');
  });
});
