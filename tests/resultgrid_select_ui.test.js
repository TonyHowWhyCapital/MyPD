/**
 * @jest-environment jsdom
 */
import { act, Simulate } from 'react-dom/test-utils';
import { mouseDownOn } from './resultgrid_fake';
import {
  cell, cleanUp, click, corner, dataTransfer, enter, headOf, holder, lit, mark, mount, names,
  number, picked, release, ringed, setPlatform, shade, showNewResult, sortById, moveIdLast,
  near, nearHeads,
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

describe('selecting with the mouse', () => {
  test('a press on a cell selects it and rings it; on a row number it selects the record', () => {
    mount();
    mouseDownOn(cell(1, 1));
    expect(picked()).toEqual([['bb']]);
    expect(ringed()).toEqual(['bb']);
    mouseDownOn(number(2));
    expect(lit()).toEqual(['3']);
    expect(picked()).toEqual([['2', 'aa', 'x']]);
    expect(ringed()).toEqual([]);
  });

  test('the corner selects everything', () => {
    mount();
    mouseDownOn(corner());
    // the corner is drawn selected too
    expect(lit()).toEqual(['#', '1', '2', '3', '4', '5']);
    expect(picked()).toHaveLength(5);
    expect(picked().every(cells => cells.length === 3)).toBe(true);
  });

  test('a click is not a press: the selection is made when the button goes down', () => {
    mount();
    click(cell(1, 1));
    click(number(0));
    expect(picked()).toEqual([]);
    expect(lit()).toEqual([]);
  });

  test('the buttons that open the menu pick nothing', () => {
    mount();
    mouseDownOn(cell(1, 1), { button: 2 });
    mouseDownOn(number(0), { button: 1 });
    expect(picked()).toEqual([]);
  });

  test('a new result starts with nothing selected', () => {
    mount();
    mouseDownOn(cell(1, 1));
    showNewResult();
    expect(picked()).toEqual([]);
  });
});

describe('Ctrl: adding and taking out', () => {
  test('row numbers are added, and taken out again', () => {
    mount();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { ctrlKey: true });
    mouseDownOn(number(4), { ctrlKey: true });
    expect(lit()).toEqual(['1', '3', '5']);
    mouseDownOn(number(2), { ctrlKey: true });
    expect(lit()).toEqual(['1', '5']);
    mouseDownOn(number(0), { ctrlKey: true });
    mouseDownOn(number(4), { ctrlKey: true });
    expect(lit()).toEqual([]);
    expect(picked()).toEqual([]);
  });

  test('cells are added and taken out one by one, the ring on the one pressed last', () => {
    mount();
    mouseDownOn(cell(0, 0));
    mouseDownOn(cell(2, 1), { ctrlKey: true });
    mouseDownOn(cell(2, 2), { ctrlKey: true });
    expect(shade()[0]).toEqual(['[3]', 'cc', 'x']);
    expect(shade()[2]).toEqual(['2', '[aa]', '[x]']);
    expect(ringed()).toEqual(['x']);
    mouseDownOn(cell(2, 1), { ctrlKey: true });
    expect(picked()).toEqual([['3'], ['x']]);
    expect(ringed()).toEqual([]);
  });

  test('a press that adds to a selection of the other kind is a plain press', () => {
    mount();
    mouseDownOn(number(1));
    mouseDownOn(cell(3, 1), { ctrlKey: true });
    expect(picked()).toEqual([['dd']]);
    mouseDownOn(number(1), { ctrlKey: true });
    expect(lit()).toEqual(['2']);
    expect(picked()).toEqual([['1', 'bb', 'y']]);
  });

  test('on macOS it is Cmd that adds, and Ctrl with a press picks nothing', () => {
    setPlatform('MacIntel');
    mount();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { metaKey: true });
    expect(lit()).toEqual(['1', '3']);
    // Ctrl and the button is the context menu: what is selected stays
    mouseDownOn(number(4), { ctrlKey: true });
    mouseDownOn(cell(1, 1), { ctrlKey: true });
    expect(lit()).toEqual(['1', '3']);
    expect(picked()).toHaveLength(2);
    // Ctrl alone is not what adds there
    mouseDownOn(number(3));
    expect(lit()).toEqual(['4']);
  });

  test('elsewhere Cmd is not the key: a press with it is a plain press', () => {
    setPlatform('Win32');
    mount();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { metaKey: true });
    expect(lit()).toEqual(['3']);
  });
});

describe('Shift: a range in the order drawn', () => {
  test('rows: the lines between, which are other records once the rows are sorted', () => {
    mount();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { shiftKey: true });
    expect(picked().map(cells => cells[1])).toEqual(['cc', 'bb', 'aa']);
    sortById();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { shiftKey: true });
    // the lines 1 to 3 are the records with id NULL, 1 and 2
    expect(picked().map(cells => cells[1])).toEqual(['dd', 'bb', 'aa']);
    expect(lit()).toEqual(['1', '2', '3']);
  });

  test('rows: the same records stay selected, wherever they are drawn after another sort', () => {
    mount();
    sortById();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { shiftKey: true });
    click(mark('id'));
    // descending: 10, 3, 2, 1, NULL; the records NULL, 1 and 2 are on the lines 3, 4 and 5
    expect(lit()).toEqual(['3', '4', '5']);
    expect(picked().map(cells => cells[1])).toEqual(['aa', 'bb', 'dd']);
  });

  test('cells: the rectangle of drawn lines by drawn columns', () => {
    mount();
    sortById();
    moveIdLast();
    expect(names()).toEqual(['name', 'kind', 'id']);
    mouseDownOn(cell(0, 0));
    mouseDownOn(cell(1, 1), { shiftKey: true });
    expect(shade().slice(0, 3)).toEqual([
      ['[dd]', '[y]', 'NULL'],
      ['[bb]', '[y]', '1'],
      ['aa', 'x', '2'],
    ]);
    // the anchor keeps the ring
    expect(ringed()).toEqual(['dd']);
  });

  test('a second Shift press takes the range from the same anchor again', () => {
    mount();
    mouseDownOn(number(1));
    mouseDownOn(number(3), { shiftKey: true });
    mouseDownOn(number(0), { shiftKey: true });
    expect(lit()).toEqual(['1', '2']);
  });

  test('with Ctrl too the range is added to what was selected', () => {
    mount();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { ctrlKey: true });
    mouseDownOn(number(4), { ctrlKey: true, shiftKey: true });
    // from the anchor, line 3, to line 5, added to line 1
    expect(lit()).toEqual(['1', '3', '4', '5']);
  });

  test('with nothing selected, or cells, on a row number it is a plain press', () => {
    mount();
    mouseDownOn(number(3), { shiftKey: true });
    expect(lit()).toEqual(['4']);
    mouseDownOn(cell(0, 0));
    mouseDownOn(number(2), { shiftKey: true });
    expect(lit()).toEqual(['3']);
  });
});

describe('a drag', () => {
  test('over cells takes the rectangle from the one pressed, and follows the pointer back', () => {
    mount();
    mouseDownOn(cell(0, 0));
    enter(cell(1, 1));
    enter(cell(2, 2));
    expect(picked()).toEqual([['3', 'cc', 'x'], ['1', 'bb', 'y'], ['2', 'aa', 'x']]);
    enter(cell(1, 0));
    expect(picked()).toEqual([['3'], ['1']]);
    release();
    enter(cell(4, 2));
    expect(picked()).toEqual([['3'], ['1']]);
  });

  test('over row numbers takes the lines, and ends when the button goes up anywhere', () => {
    mount();
    mouseDownOn(number(1));
    enter(number(3));
    expect(lit()).toEqual(['2', '3', '4']);
    enter(number(2));
    expect(lit()).toEqual(['2', '3']);
    release();
    enter(number(4));
    expect(lit()).toEqual(['2', '3']);
  });

  test('from a cell onto a row number changes nothing', () => {
    mount();
    mouseDownOn(cell(0, 0));
    enter(number(3));
    expect(picked()).toEqual([['3']]);
  });

  test('D4: from a row number onto the cells, the rows are taken by the height of the pointer', () => {
    mount();
    mouseDownOn(number(1));
    enter(cell(3, 1));
    expect(lit()).toEqual(['2', '3', '4']);
    enter(cell(4, 2));
    expect(lit()).toEqual(['2', '3', '4', '5']);
    enter(cell(0, 0));
    expect(lit()).toEqual(['1', '2']);
    // back on the row numbers it goes on as before
    enter(number(2));
    expect(lit()).toEqual(['2', '3']);
  });

  test('D4: a row number drag over a sorted result takes the drawn lines', () => {
    mount();
    sortById();
    mouseDownOn(number(1));
    enter(cell(3, 2));
    expect(picked().map(cells => cells[1])).toEqual(['bb', 'aa', 'cc']);
  });

  test('with Ctrl held it adds the span to what was selected before the press', () => {
    mount();
    mouseDownOn(number(0));
    mouseDownOn(number(2), { ctrlKey: true });
    enter(number(3));
    expect(lit()).toEqual(['1', '3', '4']);
  });

  test('over cells with Ctrl held it adds the rectangle to the cells already selected', () => {
    mount();
    mouseDownOn(cell(0, 0));
    release();
    mouseDownOn(cell(2, 0), { ctrlKey: true });
    enter(cell(3, 1));
    expect(picked()).toEqual([['3'], ['2', 'aa'], ['NULL', 'dd']]);
  });

  test('without Ctrl a new press and drag replace what was selected', () => {
    mount();
    mouseDownOn(number(0));
    release();
    mouseDownOn(number(2));
    enter(number(3));
    expect(lit()).toEqual(['3', '4']);
  });

  test('is taken in the drawn order of a sorted result', () => {
    mount();
    sortById();
    mouseDownOn(number(1));
    enter(number(3));
    expect(picked().map(cells => cells[1])).toEqual(['bb', 'aa', 'cc']);
  });

  test('a Shift press starts none: the range stays when the pointer slips onto the next one', () => {
    mount();
    mouseDownOn(number(0));
    release();
    mouseDownOn(number(3), { shiftKey: true });
    enter(number(4));
    expect(lit()).toEqual(['1', '2', '3', '4']);
    release();
    mouseDownOn(cell(0, 0));
    release();
    mouseDownOn(cell(2, 1), { shiftKey: true });
    enter(cell(2, 2));
    expect(picked()).toEqual([['3', 'cc'], ['1', 'bb'], ['2', 'aa']]);
  });

  test('C2: once the button is up, moving on changes nothing, though the mouseup never came', () => {
    mount();
    mouseDownOn(cell(0, 0));
    enter(cell(4, 2), 0);
    expect(picked()).toEqual([['3']]);
    // the drag is over: a press is needed for another
    enter(cell(2, 2));
    expect(picked()).toEqual([['3']]);
    mouseDownOn(number(1));
    enter(number(3), 0);
    expect(lit()).toEqual(['2']);
  });
});

describe('D1: a column lands where the bar was shown', () => {
  const start = (from) => {
    const transfer = dataTransfer();
    act(() => Simulate.dragStart(headOf(from), { dataTransfer: transfer }));
    return transfer;
  };
  const header = () => holder().querySelector('.chiner-resultgrid-head');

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

describe('U2: the row numbers and the headings by a selection of cells', () => {
  test('a Shift range of 2 lines by 2 columns marks those numbers and headings, no others', () => {
    mount();
    mouseDownOn(cell(1, 0));
    mouseDownOn(cell(2, 1), { shiftKey: true });
    expect(near()).toEqual(['2', '3']);
    expect(nearHeads()).toEqual(['id', 'name']);
    // a mark is not a selection: the numbers are not lit as a selected row's
    expect(lit()).toEqual([]);
  });

  test('the marks follow the records and the columns after a sort and a move', () => {
    mount();
    mouseDownOn(cell(1, 0));
    mouseDownOn(cell(2, 1), { shiftKey: true });
    sortById();
    moveIdLast();
    // ids 1 and 2 are drawn on lines 2 and 3 once sorted (NULL first), id is the last heading
    expect(picked()).toEqual([['bb', '1'], ['aa', '2']]);
    expect(near()).toEqual(['2', '3']);
    expect(nearHeads()).toEqual(['name', 'id']);
  });

  test('rows and all mark no heading, and draw the numbers as before', () => {
    mount();
    mouseDownOn(number(1));
    expect(near()).toEqual([]);
    expect(nearHeads()).toEqual([]);
    expect(lit()).toEqual(['2']);
    mouseDownOn(corner());
    expect(near()).toEqual([]);
    expect(nearHeads()).toEqual([]);
  });
});
