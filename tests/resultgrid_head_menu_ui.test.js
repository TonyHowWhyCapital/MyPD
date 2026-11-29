/**
 * @jest-environment jsdom
 */
import { act, Simulate } from 'react-dom/test-utils';
import { mouseDownOn } from './resultgrid_fake';
import {
  cell, choose, cleanUp, copied, headOf, items, key, mark, mount, moveIdLast, names, picked,
} from './resultgrid_select_fake';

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

const headMenu = name => act(() => Simulate.contextMenu(headOf(name), { clientX: 50, clientY: 5 }));
const texts = () => Array.from(document.querySelectorAll('.fake-menu li'))
  .map(li => li.textContent.split('|')[1]);
const lastView = seen => seen.mock.calls[seen.mock.calls.length - 1][0];
const width = name => parseInt(headOf(name).style.width, 10);

describe('U5: the context menu of a heading', () => {
  test('a right click on a heading opens the menu for that column, in this order', () => {
    mount();
    headMenu('name');
    expect(items()).toEqual(['sortAsc', 'sortDesc', 'selectColumn', 'copyName', 'fitColumn', 'fitAll']);
    expect(texts()).toEqual(['遞增排序', '遞減排序', '選取整欄', '複製欄名', '最適欄寬（這一欄）',
      '全部欄位最適欄寬']);
  });

  test('opening it leaves the selection as it was', () => {
    mount();
    mouseDownOn(cell(1, 1));
    headMenu('kind');
    expect(picked()).toEqual([['bb']]);
  });

  test('遞增排序 and 遞減排序 set the direction, and the one held is not offered', () => {
    const seen = jest.fn();
    mount({ seen });
    headMenu('id');
    choose('sortAsc');
    expect(lastView(seen).sorts).toEqual([{ key: 0, dir: 'asc' }]);
    headMenu('id');
    expect(items()).toEqual(['sortDesc', 'unsort', 'clearSorts', 'selectColumn', 'copyName',
      'fitColumn', 'fitAll']);
    choose('sortDesc');
    expect(lastView(seen).sorts).toEqual([{ key: 0, dir: 'desc' }]);
    headMenu('id');
    expect(items()).toEqual(['sortAsc', 'unsort', 'clearSorts', 'selectColumn', 'copyName',
      'fitColumn', 'fitAll']);
  });

  test('a column already second in a two-column sort keeps its place', () => {
    const seen = jest.fn();
    mount({ seen });
    act(() => Simulate.click(mark('kind')));
    act(() => Simulate.click(mark('id')));
    headMenu('id');
    choose('sortDesc');
    expect(lastView(seen).sorts).toEqual([{ key: 2, dir: 'asc' }, { key: 0, dir: 'desc' }]);
  });

  test('取消這欄的排序 takes this column out, 清除全部排序 every one', () => {
    const seen = jest.fn();
    mount({ seen });
    act(() => Simulate.click(mark('kind')));
    act(() => Simulate.click(mark('id')));
    headMenu('kind');
    choose('unsort');
    expect(lastView(seen).sorts).toEqual([{ key: 0, dir: 'asc' }]);
    headMenu('name');
    expect(items()).toContain('clearSorts');
    expect(items()).not.toContain('unsort');
    choose('clearSorts');
    expect(lastView(seen).sorts).toEqual([]);
  });

  test('選取整欄 selects every cell of the column, and Ctrl+C copies them top to bottom', () => {
    const root = mount();
    mouseDownOn(cell(0, 0));
    headMenu('name');
    choose('selectColumn');
    expect(picked()).toEqual([['cc'], ['bb'], ['aa'], ['dd'], ['ee']]);
    key(root, 'c');
    expect(copied()).toEqual([['cc', 'bb', 'aa', 'dd', 'ee'].join('\n')]);
  });

  test('複製欄名 copies the name as the result gave it', () => {
    mount();
    headMenu('kind');
    choose('copyName');
    expect(copied()).toEqual(['kind']);
  });

  test('還原欄位 is offered once the columns were moved, and puts them back keeping the sort', () => {
    const seen = jest.fn();
    mount({ seen });
    act(() => Simulate.click(mark('id')));
    headMenu('id');
    expect(items()).not.toContain('reset');
    moveIdLast();
    expect(names()).toEqual(['name', 'kind', 'id']);
    headMenu('id');
    expect(items()[items().length - 1]).toBe('reset');
    choose('reset');
    expect(names()).toEqual(['id', 'name', 'kind']);
    expect(lastView(seen).sorts).toEqual([{ key: 0, dir: 'asc' }]);
  });

  test('a moved column\'s menu acts on that column, whatever its place on screen', () => {
    const seen = jest.fn();
    mount({ seen });
    moveIdLast();
    headMenu('id');
    choose('sortAsc');
    expect(lastView(seen).sorts).toEqual([{ key: 0, dir: 'asc' }]);
  });

  test('after it, a right click on a cell opens the menu of the selection again', () => {
    mount();
    headMenu('id');
    act(() => Simulate.contextMenu(cell(0, 0), { clientX: 5, clientY: 9 }));
    expect(items()).toEqual(['copyCell', 'copyRow', 'copyAll']);
  });
});

describe('U5: the best widths from a heading\'s menu', () => {
  let getContext;
  beforeEach(() => {
    getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => ({ font: '', measureText: text => ({ width: text.length * 10 }) }));
  });
  afterEach(() => getContext.mockRestore());

  test('最適欄寬（這一欄） fits that column only, 全部欄位最適欄寬 every one', () => {
    mount();
    const before = ['id', 'name', 'kind'].map(width);
    headMenu('name');
    choose('fitColumn');
    // "name ▼9" is seven characters at 10 px, and the room of a cell
    expect(width('name')).toBe(90);
    expect(width('id')).toBe(before[0]);
    expect(width('kind')).toBe(before[2]);
    headMenu('id');
    choose('fitAll');
    expect(['id', 'name', 'kind'].map(width)).toEqual([70, 90, 90]);
  });
});
