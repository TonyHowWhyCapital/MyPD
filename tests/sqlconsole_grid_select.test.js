import {
  pick, span, merge, holds, holdsRow, covers, rowsOf, rowsText, selectionText, holdsCellIn,
  cellColumns, columnCells,
} from '../src/lib/sqlconsole/grid_select';
import { plainView } from '../src/lib/sqlconsole/grid_view';

const cell = (row, col) => ({ kind: 'cell', row, col });
const row = at => ({ kind: 'row', row: at });
const ALL = { kind: 'all' };

// five records and three columns, drawn the way a sort and a moved column draw them: the
// records top to bottom are 3, 1, 2, 0, 4 of the result, the columns left to right 2, 0, 1
const shape = { columns: [2, 0, 1], rows: [3, 1, 2, 0, 4], rowCount: 5 };
const asResult = { columns: [0, 1, 2], rows: null, rowCount: 5 };

// what a selection holds, as a list of "row:col" in the result's order, whatever its kind
const held = (selection, rowCount = 5, colCount = 3) => {
  const found = [];
  for (let r = 0; r < rowCount; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      if (holds(selection, r, c)) {
        found.push(`${r}:${c}`);
      }
    }
  }
  return found;
};
const rowsHeld = (selection, rowCount = 5) => Array.from({ length: rowCount }, (_, at) => at)
  .filter(at => holdsRow(selection, at));

const plainPress = target => pick(null, target, {}, shape);
const press = (selection, target, modes) => pick(selection, target, modes, shape);

describe('a plain press', () => {
  test('selects just the row, or just the cell', () => {
    expect(rowsHeld(plainPress(row(2)))).toEqual([2]);
    expect(held(plainPress(cell(2, 1)))).toEqual(['2:1']);
  });

  test('replaces what was selected, even of the other kind', () => {
    const cells = press(plainPress(cell(0, 0)), cell(1, 1), {});
    expect(held(cells)).toEqual(['1:1']);
    expect(rowsHeld(press(cells, row(4), {}))).toEqual([4]);
    expect(held(press(plainPress(row(4)), cell(0, 2), {}))).toEqual(['0:2']);
  });

  test('on the corner selects all', () => {
    const everything = press(plainPress(cell(0, 0)), ALL, { add: true, extend: true });
    expect(everything).toEqual({ kind: 'all' });
    expect(held(everything)).toHaveLength(15);
    expect(rowsHeld(everything)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('Shift: a range in the drawn order', () => {
  test('rows: every drawn row between the anchor and the target, stored by place in the result', () => {
    const anchor = plainPress(row(3));
    // drawn: 3 1 2 0 4; from the first line to the third is records 3, 1, 2
    expect(rowsHeld(press(anchor, row(2), { extend: true }))).toEqual([1, 2, 3]);
    // upwards or downwards alike
    expect(rowsHeld(press(plainPress(row(0)), row(1), { extend: true }))).toEqual([0, 1, 2]);
    expect(rowsHeld(press(plainPress(row(0)), row(3), { extend: true }))).toEqual([0, 1, 2, 3]);
  });

  test('rows: the same press is another range when the rows are drawn in the result\'s order', () => {
    expect(rowsHeld(pick(plainPress(row(3)), row(2), { extend: true }, asResult))).toEqual([2, 3]);
  });

  test('rows: it replaces what was selected and keeps the anchor', () => {
    const first = press(plainPress(row(3)), row(1), { extend: true });
    const second = press(first, row(4), { extend: true });
    expect(rowsHeld(second)).toEqual([0, 1, 2, 3, 4]);
    const back = press(second, row(1), { extend: true });
    expect(rowsHeld(back)).toEqual([1, 3]);
    expect(back.anchor).toBe(3);
  });

  test('cells: the rectangle of drawn rows by drawn columns', () => {
    // from record 3, column 1 (second drawn column... the last one) to record 2, column 2 (first)
    const range = press(plainPress(cell(3, 1)), cell(2, 2), { extend: true });
    // drawn columns 2, 0, 1: from 1 to 2 is all three; drawn rows 3, 1, 2: records 3, 1, 2
    expect(held(range)).toEqual([
      '1:0', '1:1', '1:2', '2:0', '2:1', '2:2', '3:0', '3:1', '3:2',
    ]);
    const narrow = press(plainPress(cell(3, 0)), cell(1, 2), { extend: true });
    // columns drawn 2, 0: records 3, 1
    expect(held(narrow)).toEqual(['1:0', '1:2', '3:0', '3:2']);
    expect(narrow.anchor).toEqual({ row: 3, col: 0 });
  });

  test('cells: the columns are taken in the drawn order, not the result\'s', () => {
    const range = press(plainPress(cell(3, 2)), cell(3, 1), { extend: true });
    expect(held(range)).toEqual(['3:0', '3:1', '3:2']);
    expect(held(pick(plainPress(cell(3, 2)), cell(3, 1), { extend: true }, asResult)))
      .toEqual(['3:1', '3:2']);
  });

  test('with no anchor, or an anchor of the other kind, it is a plain press', () => {
    expect(rowsHeld(press(null, row(2), { extend: true }))).toEqual([2]);
    expect(held(press(null, cell(2, 1), { extend: true }))).toEqual(['2:1']);
    expect(held(press(plainPress(row(0)), cell(2, 1), { extend: true }))).toEqual(['2:1']);
    expect(rowsHeld(press(plainPress(cell(0, 0)), row(4), { extend: true }))).toEqual([4]);
    expect(rowsHeld(press(ALL, row(4), { extend: true }))).toEqual([4]);
  });
});

describe('Cmd or Ctrl: toggling', () => {
  test('rows are added, and the pressed one becomes the anchor', () => {
    const two = press(plainPress(row(0)), row(3), { add: true });
    expect(rowsHeld(two)).toEqual([0, 3]);
    expect(two.anchor).toBe(3);
    expect(rowsHeld(press(two, row(0), { add: true }))).toEqual([3]);
  });

  test('cells are added one by one, a record may hold some of its cells only', () => {
    const picked = press(press(plainPress(cell(0, 0)), cell(0, 2), { add: true }),
      cell(4, 1), { add: true });
    expect(held(picked)).toEqual(['0:0', '0:2', '4:1']);
    expect(picked.anchor).toEqual({ row: 4, col: 1 });
    expect(held(press(picked, cell(0, 2), { add: true }))).toEqual(['0:0', '4:1']);
  });

  test('taking the last one out leaves nothing selected', () => {
    expect(press(plainPress(row(2)), row(2), { add: true })).toBeNull();
    expect(press(plainPress(cell(2, 1)), cell(2, 1), { add: true })).toBeNull();
    const two = press(plainPress(cell(2, 1)), cell(2, 0), { add: true });
    const one = press(two, cell(2, 1), { add: true });
    expect(held(one)).toEqual(['2:0']);
    expect(press(one, cell(2, 0), { add: true })).toBeNull();
  });

  test('on a selection of the other kind, or none, it is a plain press', () => {
    expect(rowsHeld(press(null, row(1), { add: true }))).toEqual([1]);
    expect(held(press(plainPress(row(0)), cell(1, 1), { add: true }))).toEqual(['1:1']);
    expect(rowsHeld(press(plainPress(cell(0, 0)), row(1), { add: true }))).toEqual([1]);
    expect(held(press(ALL, cell(1, 1), { add: true }))).toEqual(['1:1']);
  });
});

describe('Cmd or Ctrl with Shift', () => {
  test('rows: the range from the anchor is added to what is selected', () => {
    const picked = press(plainPress(row(4)), row(3), { add: true });
    // the anchor is record 3, the first line; the range down to record 2 is records 3, 1, 2
    const more = press(picked, row(2), { add: true, extend: true });
    expect(rowsHeld(more)).toEqual([1, 2, 3, 4]);
    expect(more.anchor).toBe(3);
  });

  test('cells: the rectangle from the anchor is added', () => {
    const picked = press(plainPress(cell(4, 0)), cell(3, 2), { add: true });
    const more = press(picked, cell(2, 2), { add: true, extend: true });
    expect(held(more)).toEqual(['1:2', '2:2', '3:2', '4:0']);
  });
});

describe('a selection is never changed', () => {
  test('whatever the press', () => {
    const rows = press(plainPress(row(0)), row(1), { add: true });
    const cells = press(plainPress(cell(0, 0)), cell(1, 1), { add: true });
    const frozen = s => JSON.stringify(
      s.kind === 'rows'
        ? { r: Array.from(s.rows), a: s.anchor }
        : { c: Array.from(s.cells).map(([k, v]) => [k, Array.from(v)]), a: s.anchor },
    );
    const before = [frozen(rows), frozen(cells)];
    [{ add: true }, { extend: true }, { add: true, extend: true }, {}].forEach((modes) => {
      press(rows, row(0), modes);
      press(rows, row(4), modes);
      press(cells, cell(0, 0), modes);
      press(cells, cell(4, 2), modes);
    });
    expect([frozen(rows), frozen(cells)]).toEqual(before);
  });

  test('a cell taken out of a range does not leave the rest of the range', () => {
    const range = press(plainPress(cell(3, 2)), cell(2, 1), { extend: true });
    const less = press(range, cell(1, 0), { add: true });
    expect(held(range)).toHaveLength(9);
    expect(held(less)).toHaveLength(8);
    expect(holds(less, 1, 0)).toBe(false);
    expect(holds(less, 1, 1)).toBe(true);
    expect(holds(range, 1, 0)).toBe(true);
  });
});

describe('span and merge', () => {
  test('span is the range between two targets, the first the anchor', () => {
    const rows = span(row(4), row(1), shape);
    expect(rowsHeld(rows)).toEqual([0, 1, 2, 4]);
    expect(rows.anchor).toBe(4);
    const cells = span(cell(1, 1), cell(2, 0), shape);
    expect(held(cells)).toEqual(['1:0', '1:1', '2:0', '2:1']);
    expect(cells.anchor).toEqual({ row: 1, col: 1 });
  });

  test('a span of a target to itself is that target', () => {
    expect(rowsHeld(span(row(2), row(2), shape))).toEqual([2]);
    expect(held(span(cell(2, 2), cell(2, 2), shape))).toEqual(['2:2']);
  });

  test('targets of different kinds give the second', () => {
    expect(held(span(row(1), cell(2, 2), shape))).toEqual(['2:2']);
    expect(span(cell(1, 1), ALL, shape)).toEqual({ kind: 'all' });
  });

  test('merge joins two selections of one kind and keeps the second\'s anchor', () => {
    const rows = merge(plainPress(row(0)), span(row(3), row(2), shape));
    expect(rowsHeld(rows)).toEqual([0, 1, 2, 3]);
    expect(rows.anchor).toBe(3);
    const cells = merge(span(cell(0, 0), cell(0, 1), shape), plainPress(cell(0, 2)));
    expect(held(cells)).toEqual(['0:0', '0:1', '0:2']);
    expect(cells.anchor).toEqual({ row: 0, col: 2 });
  });

  test('merge of two kinds, or of nothing, is the second', () => {
    expect(held(merge(plainPress(row(0)), plainPress(cell(1, 1))))).toEqual(['1:1']);
    expect(rowsHeld(merge(null, plainPress(row(2))))).toEqual([2]);
    expect(merge(plainPress(row(2)), null)).toBeNull();
    expect(merge(ALL, plainPress(row(2))).kind).toBe('rows');
  });
});

describe('what is drawn selected', () => {
  const rows = press(plainPress(row(1)), row(3), { add: true });
  const cells = press(plainPress(cell(1, 0)), cell(2, 2), { add: true });

  test('holds: a selected row holds all its cells, all holds all, nothing holds nothing', () => {
    expect(held(rows)).toEqual(['1:0', '1:1', '1:2', '3:0', '3:1', '3:2']);
    expect(held(cells)).toEqual(['1:0', '2:2']);
    expect(holds(ALL, 4, 2)).toBe(true);
    expect(holds(null, 0, 0)).toBe(false);
  });

  test('holdsRow: the numbers of selected rows and of all, not of rows with some cells selected', () => {
    expect(rowsHeld(rows)).toEqual([1, 3]);
    expect(rowsHeld(cells)).toEqual([]);
    expect(rowsHeld(ALL)).toEqual([0, 1, 2, 3, 4]);
    expect(rowsHeld(null)).toEqual([]);
  });

  test('covers: a right click inside the selection', () => {
    expect(covers(rows, row(3))).toBe(true);
    expect(covers(rows, row(0))).toBe(false);
    expect(covers(rows, cell(1, 2))).toBe(true);
    expect(covers(rows, cell(0, 2))).toBe(false);
    expect(covers(rows, ALL)).toBe(false);
    expect(covers(cells, cell(2, 2))).toBe(true);
    expect(covers(cells, cell(2, 1))).toBe(false);
    expect(covers(cells, row(1))).toBe(false);
    expect(covers(ALL, cell(0, 0))).toBe(true);
    expect(covers(ALL, row(4))).toBe(true);
    expect(covers(ALL, ALL)).toBe(true);
    expect(covers(null, cell(0, 0))).toBe(false);
  });

  test('rowsOf: the records it touches in the drawn order', () => {
    expect(rowsOf(rows, shape)).toEqual([3, 1]);
    expect(rowsOf(cells, shape)).toEqual([1, 2]);
    expect(rowsOf(ALL, shape)).toEqual([3, 1, 2, 0, 4]);
    expect(rowsOf(rows, asResult)).toEqual([1, 3]);
    expect(rowsOf(ALL, asResult)).toEqual([0, 1, 2, 3, 4]);
    expect(rowsOf(null, shape)).toEqual([]);
  });

  test('rowsOf gives a list of its own', () => {
    const order = [1, 0];
    const own = rowsOf(ALL, { columns: [0], rows: order, rowCount: 2 });
    own.push(9);
    expect(order).toEqual([1, 0]);
  });
});

describe('what a copy writes', () => {
  const columns = ['a', 'b', 'c'].map(name => ({ name, typeName: '', jdbcType: 12 }));
  // five records of three cells; drawn with the columns c, a, b and the records 3, 1, 2, 0, 4
  const data = [
    ['0a', '0b', '0c'],
    ['1a', 'say "hi"', '1c'],
    ['2a', '2b', null],
    ['3a', '3b', '3c'],
    ['4a', '4b', '4c'],
  ];
  const view = { ...plainView(3), order: [2, 0, 1] };
  const order = [3, 1, 2, 0, 4];
  const text = selection => selectionText(selection, view, order, columns, data);

  test('nothing selected copies nothing', () => {
    expect(text(null)).toBeNull();
  });

  test('one cell is its value as it is, unquoted', () => {
    expect(text(plainPress(cell(1, 1)))).toBe('say "hi"');
    expect(text(plainPress(cell(2, 2)))).toBe('NULL');
  });

  test('several cells are quoted as a row is, a record to a line, in the drawn order', () => {
    const block = press(plainPress(cell(3, 1)), cell(1, 2), { extend: true });
    expect(text(block)).toBe(['3c\t3a\t3b', '1c\t1a\t"say ""hi"""'].join('\n'));
  });

  test('ragged cells from Cmd clicks: each record its own cells, in the shown column order', () => {
    const ragged = press(press(press(plainPress(cell(0, 1)), cell(3, 2), { add: true }),
      cell(3, 1), { add: true }), cell(4, 0), { add: true });
    expect(text(ragged)).toBe(['3c\t3b', '0b', '4a'].join('\n'));
  });

  test('two cells of one record are quoted, two of different records are two lines', () => {
    expect(text(press(plainPress(cell(2, 2)), cell(2, 0), { add: true }))).toBe('NULL\t2a');
    expect(text(press(plainPress(cell(2, 2)), cell(4, 2), { add: true }))).toBe('NULL\n4c');
  });

  test('rows are those records\' lines, the cells in the shown column order, no header', () => {
    expect(text(plainPress(row(1)))).toBe('1c\t1a\t"say ""hi"""');
    const rows = press(press(plainPress(row(0)), row(1), { add: true }), row(4), { add: true });
    expect(text(rows)).toBe(['1c\t1a\t"say ""hi"""', '0c\t0a\t0b', '4c\t4a\t4b'].join('\n'));
  });

  test('all is the header line and every row as shown', () => {
    expect(text(ALL).split('\n')).toEqual([
      'c\ta\tb',
      '3c\t3a\t3b',
      '1c\t1a\t"say ""hi"""',
      'NULL\t2a\t2b',
      '0c\t0a\t0b',
      '4c\t4a\t4b',
    ]);
    expect(selectionText(ALL, plainView(3), null, columns, data.slice(0, 1)))
      .toBe('a\tb\tc\n0a\t0b\t0c');
  });

  test('rowsText is the whole records of the cells selected, no header', () => {
    const block = press(plainPress(cell(3, 1)), cell(1, 1), { extend: true });
    expect(rowsText(block, view, order, data)).toBe(['3c\t3a\t3b', '1c\t1a\t"say ""hi"""'].join('\n'));
    expect(rowsText(plainPress(cell(0, 2)), view, null, data)).toBe('0c\t0a\t0b');
  });
});

describe('U2: the rows and the columns that hold a selected cell', () => {
  const cols = selection => Array.from(cellColumns(selection)).sort();

  test('a row holds a selected cell only in a selection of cells', () => {
    const cells = press(plainPress(cell(2, 1)), cell(4, 0), { add: true });
    expect([0, 1, 2, 3, 4].filter(at => holdsCellIn(cells, at))).toEqual([2, 4]);
    expect(holdsCellIn(plainPress(row(2)), 2)).toBe(false);
    expect(holdsCellIn(ALL, 2)).toBe(false);
    expect(holdsCellIn(null, 2)).toBe(false);
  });

  test('the columns are those of every record, each once', () => {
    const ragged = press(press(plainPress(cell(0, 1)), cell(3, 2), { add: true }), cell(4, 1),
      { add: true });
    expect(cols(ragged)).toEqual([1, 2]);
    expect(cols(span(cell(3, 2), cell(1, 0), shape))).toEqual([0, 2]);
  });

  test('rows, all and nothing touch no column of their own', () => {
    expect(cols(plainPress(row(1)))).toEqual([]);
    expect(cols(ALL)).toEqual([]);
    expect(cols(null)).toEqual([]);
  });
});

describe('U5: every cell of one column', () => {
  test('a selection of cells of every record by the column, the anchor on the first drawn line', () => {
    const column = columnCells(shape, 0);
    expect(held(column)).toEqual(['0:0', '1:0', '2:0', '3:0', '4:0']);
    expect(column.anchor).toEqual({ row: 3, col: 0 });
    expect(new Set(column.cells.values()).size).toBe(1);
    expect(columnCells(asResult, 2).anchor).toEqual({ row: 0, col: 2 });
  });

  test('no rows: nothing', () => {
    expect(columnCells({ columns: [0], rows: null, rowCount: 0 }, 0)).toBeNull();
  });
});

describe('U12: a copy writes NULL as the grid draws it, an empty text stays empty', () => {
  const columns = ['a', 'b', 'c'].map(name => ({ name, typeName: '', jdbcType: 12 }));
  const data = [
    ['x', null, ''],
    [null, '', 'y'],
  ];
  const view = plainView(3);
  const text = selection => selectionText(selection, view, null, columns, data);

  test('one NULL cell copies NULL, one empty text nothing', () => {
    expect(text(plainPress(cell(0, 1)))).toBe('NULL');
    expect(text(plainPress(cell(0, 2)))).toBe('');
  });

  test('several cells: NULL unquoted beside an empty field', () => {
    const block = pick(plainPress(cell(0, 0)), cell(1, 2), { extend: true }, asResult);
    expect(text(block)).toBe(['x\tNULL\t', 'NULL\t\ty'].join('\n'));
  });

  test('the whole rows (複製整列) and all with its header (複製全部) write NULL too', () => {
    expect(rowsText(plainPress(cell(1, 2)), view, null, data)).toBe('NULL\t\ty');
    expect(text(plainPress(row(0)))).toBe('x\tNULL\t');
    expect(text(ALL)).toBe(['a\tb\tc', 'x\tNULL\t', 'NULL\t\ty'].join('\n'));
  });
});

describe('a range of 10,000 rows by 50 columns', () => {
  const ROWS = 10000;
  const COLS = 50;
  const big = {
    columns: Array.from({ length: COLS }, (_, at) => COLS - 1 - at),
    rows: Array.from({ length: ROWS }, (_, at) => ROWS - 1 - at),
    rowCount: ROWS,
  };

  test('is made and asked about without a cell of its own for each', () => {
    const started = Date.now();
    const range = pick(
      pick(null, cell(ROWS - 1, COLS - 1), {}, big), cell(0, 0), { extend: true }, big,
    );
    let yes = 0;
    for (let at = 0; at < ROWS; at += 1) {
      if (holds(range, at, at % COLS)) {
        yes += 1;
      }
    }
    expect(yes).toBe(ROWS);
    expect(range.cells.size).toBe(ROWS);
    expect(new Set(range.cells.values()).size).toBe(1);
    // generous: it takes a few milliseconds
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test('U2: its columns are found once per shared set, not once per record', () => {
    const range = span(cell(ROWS - 1, COLS - 1), cell(0, 0), big);
    const started = Date.now();
    const columns = cellColumns(range);
    expect(columns.size).toBe(COLS);
    expect(holdsCellIn(range, ROWS - 1)).toBe(true);
    // generous: it takes well under a millisecond
    expect(Date.now() - started).toBeLessThan(200);
  });

  test('a cell taken out of it costs one record\'s columns, not the range\'s', () => {
    const range = span(cell(ROWS - 1, COLS - 1), cell(0, 0), big);
    const less = pick(range, cell(5, 5), { add: true }, big);
    expect(holds(less, 5, 5)).toBe(false);
    expect(holds(range, 5, 5)).toBe(true);
    expect(less.cells.get(6)).toBe(range.cells.get(6));
  });
});
