/**
 * @jest-environment jsdom
 */
import { mouseDownOn } from './resultgrid_fake';
import {
  ROW_MENU, cell, choose, cleanUp, click, copied, corner, drag, items, key, line, lit, mark,
  mount, names, number, picked, rightClick, setPlatform, sortById, moveIdLast,
} from './resultgrid_select_fake';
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

afterEach(cleanUp);

describe('a right click', () => {
  test('inside the selection keeps it; outside it replaces it', () => {
    mount({ rowMenu: ROW_MENU });
    mouseDownOn(number(0));
    mouseDownOn(number(2), { ctrlKey: true });
    rightClick(number(2));
    expect(lit()).toEqual(['1', '3']);
    rightClick(cell(0, 1));
    expect(lit()).toEqual(['1', '3']);
    rightClick(number(1));
    expect(lit()).toEqual(['2']);
    expect(picked()).toEqual([['1', 'bb', 'y']]);
  });

  test('on cells: inside keeps them, on another cell or on a row number replaces them', () => {
    mount();
    mouseDownOn(cell(0, 0));
    mouseDownOn(cell(2, 2), { shiftKey: true });
    rightClick(cell(1, 1));
    expect(picked()).toHaveLength(3);
    rightClick(cell(4, 0));
    expect(picked()).toEqual([['10']]);
    mouseDownOn(cell(0, 0));
    rightClick(number(0));
    expect(lit()).toEqual(['1']);
  });

  test('on the corner replaces a selection that is not all, and keeps all', () => {
    mount();
    mouseDownOn(number(1));
    rightClick(corner());
    expect(lit()).toEqual(['#', '1', '2', '3', '4', '5']);
    rightClick(cell(2, 1));
    expect(lit()).toEqual(['#', '1', '2', '3', '4', '5']);
  });
});

describe('what the menu does with a selection', () => {
  test('rows: no copy of a cell; the rows copied in the drawn order, the cells in the shown order', () => {
    const onRowMenu = jest.fn();
    mount({ rowMenu: ROW_MENU, onRowMenu });
    sortById();
    moveIdLast();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { ctrlKey: true });
    mouseDownOn(number(4), { ctrlKey: true });
    rightClick(number(2));
    expect(items()).toEqual(['copyRow', 'copyAll', 'copyAsSql']);
    choose('copyRow');
    // the lines 1, 3 and 5 are the records with id NULL, 2 and 10
    expect(copied()).toEqual([[line('dd', 'y', 'NULL'), line('aa', 'x', '2'), line('ee', 'x', '10')].join('\n')]);
    rightClick(cell(2, 0));
    choose('sql');
    expect(onRowMenu.mock.calls).toEqual([['sql', [3, 2, 4]]]);
  });

  test('cells: the block is copied as it is shown, whole rows by the other item', () => {
    const onRowMenu = jest.fn();
    mount({ rowMenu: ROW_MENU, onRowMenu });
    sortById();
    moveIdLast();
    mouseDownOn(cell(1, 0));
    mouseDownOn(cell(2, 1), { shiftKey: true });
    rightClick(cell(2, 0));
    expect(items()).toEqual(['copyCell', 'copyRow', 'copyAll', 'copyAsSql']);
    choose('copyCell');
    rightClick(cell(1, 1));
    choose('copyRow');
    rightClick(cell(1, 1));
    choose('sql');
    expect(copied()).toEqual([
      ['bb\ty', 'aa\tx'].join('\n'),
      ['bb\ty\t1', 'aa\tx\t2'].join('\n'),
    ]);
    expect(onRowMenu.mock.calls).toEqual([['sql', [1, 2]]]);
  });

  test('one cell copies its value as it is, whole', () => {
    mount();
    mouseDownOn(cell(1, 1));
    rightClick(cell(1, 1));
    choose('copyCell');
    rightClick(cell(1, 1));
    choose('copyRow');
    expect(copied()).toEqual(['bb', line('1', 'bb', 'y')]);
  });

  test('ragged cells from Ctrl presses copy line by line', () => {
    mount();
    mouseDownOn(cell(0, 0));
    mouseDownOn(cell(0, 2), { ctrlKey: true });
    mouseDownOn(cell(3, 1), { ctrlKey: true });
    rightClick(cell(3, 1));
    choose('copyCell');
    expect(copied()).toEqual([['3\tx', 'dd'].join('\n')]);
  });

  test('all: no copy of a cell or of a row, and the parent gets every row in the drawn order', () => {
    const onRowMenu = jest.fn();
    mount({ rowMenu: ROW_MENU, onRowMenu });
    mouseDownOn(corner());
    rightClick(cell(2, 1));
    expect(items()).toEqual(['copyAll', 'copyAsSql']);
    choose('sql');
    sortById();
    rightClick(number(4));
    choose('sql');
    expect(onRowMenu.mock.calls).toEqual([['sql', [0, 1, 2, 3, 4]], ['sql', [3, 1, 2, 0, 4]]]);
  });

  test('copy all and the exports are the whole result, whatever is selected', () => {
    const onExport = jest.fn();
    mount({ onExport });
    sortById();
    mouseDownOn(number(1));
    mouseDownOn(number(3), { ctrlKey: true });
    rightClick(number(3));
    expect(items()).toEqual(['copyRow', 'copyAll', 'csv', 'xlsx']);
    choose('copyAll');
    expect(copied()[0].split('\n')).toEqual([
      line('id', 'name', 'kind'),
      line('NULL', 'dd', 'y'),
      line('1', 'bb', 'y'),
      line('2', 'aa', 'x'),
      line('3', 'cc', 'x'),
      line('10', 'ee', 'x'),
    ]);
    rightClick(number(3));
    choose('csv');
    expect(onExport).toHaveBeenCalledWith('csv');
  });
});

describe('the keys', () => {
  test('Ctrl+C copies what the menu would: a cell, a block, rows, all', () => {
    const root = mount();
    sortById();
    moveIdLast();
    mouseDownOn(cell(1, 0));
    key(root, 'c');
    mouseDownOn(cell(1, 0));
    mouseDownOn(cell(2, 1), { shiftKey: true });
    key(root, 'c');
    mouseDownOn(number(1));
    mouseDownOn(number(2), { ctrlKey: true });
    key(root, 'c');
    key(root, 'a');
    key(root, 'c');
    expect(copied().slice(0, 3)).toEqual([
      'bb',
      ['bb\ty', 'aa\tx'].join('\n'),
      [line('bb', 'y', '1'), line('aa', 'x', '2')].join('\n'),
    ]);
    expect(copied()[3].split('\n')).toHaveLength(6);
    expect(copied()[3].split('\n')[0]).toBe(line('name', 'kind', 'id'));
  });

  test('Cmd+C does the same on macOS, and nothing selected copies nothing', () => {
    setPlatform('MacIntel');
    const root = mount();
    key(root, 'c', { metaKey: true });
    expect(Copy).not.toHaveBeenCalled();
    mouseDownOn(cell(1, 1));
    key(root, 'c', { metaKey: true });
    expect(copied()).toEqual(['bb']);
  });

  test('Ctrl+A selects everything', () => {
    const root = mount();
    mouseDownOn(cell(1, 1));
    key(root, 'a');
    expect(lit()).toEqual(['#', '1', '2', '3', '4', '5']);
  });
});

describe('what is selected is the record and the column, not the place on the screen', () => {
  const texts = () => picked().reduce((all, cells) => all.concat(cells), []).sort();

  test('a block of cells is the same cells after a sort and a moved column', () => {
    const root = mount();
    mouseDownOn(cell(0, 1));
    mouseDownOn(cell(1, 2), { shiftKey: true });
    mouseDownOn(cell(4, 0), { ctrlKey: true });
    const before = texts();
    expect(before).toEqual(['10', 'bb', 'cc', 'x', 'y']);
    sortById();
    moveIdLast();
    expect(texts()).toEqual(before);
    click(mark('id'));
    drag('id', 'name');
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(texts()).toEqual(before);
    key(root, 'c');
    // the lines of the result's records 0, 1 and 4, which are 10, 1.. as the rows are drawn now
    expect(copied()[0].split('\n')).toHaveLength(3);
  });

  test('picked rows are the same records after a sort', () => {
    mount();
    mouseDownOn(number(1));
    mouseDownOn(number(3), { ctrlKey: true });
    expect(picked().map(cells => cells[1])).toEqual(['bb', 'dd']);
    sortById();
    expect(lit()).toEqual(['1', '2']);
    expect(picked().map(cells => cells[1])).toEqual(['dd', 'bb']);
  });
});
