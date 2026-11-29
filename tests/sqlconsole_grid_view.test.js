import {
  compareCells, rowOrder, shownColumns, shownRow, shownRows, plainView, isMoved,
  fitTexts,
} from '../src/lib/sqlconsole/grid_view';
import { setSort } from '../src/lib/grid_util';

const col = (name, jdbcType = 12) => ({ name, typeName: '', jdbcType });
const NUM = col('n', -5);
const TXT = col('t', 12);
const text = (clipped, length = clipped.length) => ({ clipped, length });
const bin = (clipped, length = clipped.length / 2) => ({ clipped, length, binary: true });
const sign = n => Math.sign(n) || 0;

describe('compareCells orders one column ascending', () => {
  // [smaller, larger, column]: each pair must come out -1, and 1 the other way round
  const ASCENDING = [
    ['NULL before anything', null, 0, TXT],
    ['NULL before an empty text', null, '', TXT],
    ['an empty text is text, not NULL', null, 'a', TXT],
    ['false before true', false, true, TXT],
    ['booleans before numbers', true, -1, TXT],
    ['numbers before text', 99, 'a', TXT],
    ['text before binary', 'zzz', bin('00'), TXT],
    ['a number by value, not by text', 9, 10, TXT],
    ['a negative number', -5, -3, TXT],
    ['a big integer sent as text, exactly', '9007199254740992', '9007199254740993', NUM],
    ['negative integers as text', '-5', '-3', NUM],
    ['a longer negative is smaller', '-10', '-9', NUM],
    ['decimals as text', '1.25', '1.5', NUM],
    ['more digits after the point', '1.5', '1.51', NUM],
    ['ten after nine', '9', '10', NUM],
    ['a negative before zero', '-0.5', '0', NUM],
    ['a number written without an integer part', '.5', '1', NUM],
    ['a text number beside a JS number', 2, '3', NUM],
    ['a digit string in a text column is text, 10 after 9 by the numeric collator', '9', '10', TXT],
    ['letters regardless of case', 'apple', 'Banana', TXT],
    ['a clipped text by what there is of it', text('abc', 40000), text('abd', 40000), TXT],
    ['a clipped text beside a whole one', 'abb', text('abc', 40000), TXT],
    ['binary by its hex', bin('0a'), bin('0b'), TXT],
    ['binary by hex whatever its case', bin('AB'), bin('ac'), TXT],
    ['a number with an exponent reads as a number', '5', '1e1', NUM],
    ['a number in a numeric column before text that is not one', '1e1', 'abc', NUM],
    ['NaN is text', '5', 'NaN', NUM],
  ];

  test.each(ASCENDING)('%s', (name, small, large, column) => {
    expect(sign(compareCells(small, large, column))).toBe(-1);
    expect(sign(compareCells(large, small, column))).toBe(1);
  });

  const EQUAL = [
    ['1.50 is 1.5', '1.50', '1.5', NUM],
    ['leading zeros do not count', '007', '7', NUM],
    ['-0 is 0', '-0', '0', NUM],
    ['a string and the number it reads as', '12', 12, NUM],
    ['two NULLs', null, undefined, TXT],
    ['text of different case', 'abc', 'ABC', TXT],
    ['an empty text and itself', '', '', TXT],
  ];

  test.each(EQUAL)('%s', (name, a, b, column) => {
    expect(compareCells(a, b, column)).toBe(0);
    expect(compareCells(b, a, column)).toBe(0);
  });

  test('a string in a column that is not numeric stays text whatever it reads as', () => {
    expect(sign(compareCells('10', '9', TXT))).toBe(1);
    expect(sign(compareCells('2', '10', TXT))).toBe(-1);
  });

  test('a string with an exponent is a number only in a numeric column', () => {
    expect(sign(compareCells('1e2', '99', NUM))).toBe(1);
    expect(sign(compareCells('1e2', '99', TXT))).toBe(-1);
  });

  test('an empty string in a numeric column is text, not zero', () => {
    expect(sign(compareCells('', 0, NUM))).toBe(1);
  });
});

describe('C1: every finite number compares by its exact decimal, exponent or not', () => {
  const DEC = col('d', 3);
  // a value of 15 digits or fewer comes as a JS number, and JS writes one below 1e-6 as 1e-7
  const A = '0.0000001000000000000000001';
  const B = '0.00000010000000000000000001';
  const C = 0.0000001;

  test('a tiny JS number sits by value between two long decimal texts', () => {
    expect(sign(compareCells(A, B, DEC))).toBe(1);
    expect(sign(compareCells(C, B, DEC))).toBe(-1);
    expect(sign(compareCells(C, A, DEC))).toBe(-1);
  });

  test.each([
    ['1e-7', '0.0000001'],
    [1e-7, '0.0000001'],
    ['1.5e3', '1500'],
    [1.5e3, '1500'],
    ['-2E-3', '-0.002'],
    ['.5e1', '5'],
  ])('%p equals %p', (a, b) => {
    expect(compareCells(a, b, DEC)).toBe(0);
    expect(compareCells(b, a, DEC)).toBe(0);
  });

  test('rowOrder over them is sorted, ascending and descending', () => {
    const values = [A, C, B, '-2E-3', 1.5e3, '1e-8', 2e-7, '-0.002000001'];
    const rows = values.map(v => [v]);
    const asc = rowOrder([{ key: 0, dir: 'asc' }], [DEC], rows);
    expect(asc.map(at => values[at]))
      .toEqual(['-0.002000001', '-2E-3', '1e-8', C, B, A, 2e-7, 1.5e3]);
    for (let i = 1; i < asc.length; i += 1) {
      expect(sign(compareCells(values[asc[i - 1]], values[asc[i]], DEC))).toBe(-1);
    }
    const desc = rowOrder([{ key: 0, dir: 'desc' }], [DEC], rows);
    expect(desc).toEqual([...asc].reverse());
  });

  test('NaN and Infinity stay text, a JS number or a string', () => {
    expect(sign(compareCells('Infinity', '99', DEC))).toBe(1);
    expect(compareCells(Infinity, 'Infinity', DEC)).toBe(0);
    expect(sign(compareCells(NaN, 99, DEC))).toBe(1);
  });
});

describe('rowOrder', () => {
  const columns = [col('id', 4), col('name', 12), col('kind', 12)];
  const rows = [
    [3, 'cc', 'x'],
    [1, 'aa', 'y'],
    [2, 'bb', 'x'],
    [1, 'AA', 'x'],
  ];

  test('no sort gives null, the rows as the database gave them', () => {
    expect(rowOrder([], columns, rows)).toBeNull();
  });

  test('ascending gives the indexes of the rows, and equal rows keep their order', () => {
    expect(rowOrder([{ key: 0, dir: 'asc' }], columns, rows)).toEqual([1, 3, 2, 0]);
  });

  test('descending reverses all but the rows that are equal, which stay as they were', () => {
    expect(rowOrder([{ key: 0, dir: 'desc' }], columns, rows)).toEqual([0, 2, 1, 3]);
  });

  test('two keys: the first is the stronger', () => {
    expect(rowOrder([{ key: 2, dir: 'asc' }, { key: 0, dir: 'desc' }], columns, rows))
      .toEqual([0, 2, 3, 1]);
    expect(rowOrder([{ key: 0, dir: 'asc' }, { key: 2, dir: 'asc' }], columns, rows))
      .toEqual([3, 1, 2, 0]);
  });

  test('one column of mixed kinds: NULL, booleans, numbers, text, binary', () => {
    const mixed = [[bin('ff')], ['b'], [7], [null], [true], ['a'], [false], [-1], [text('c', 99)]];
    const order = rowOrder([{ key: 0, dir: 'asc' }], [col('v')], mixed);
    expect(order.map(i => mixed[i][0])).toEqual([
      null, false, true, -1, 7, 'a', 'b', text('c', 99), bin('ff'),
    ]);
    const down = rowOrder([{ key: 0, dir: 'desc' }], [col('v')], mixed);
    expect(down.map(i => mixed[i][0])).toEqual([
      bin('ff'), text('c', 99), 'b', 'a', 7, -1, true, false, null,
    ]);
  });

  test('big integers sent as text sort exactly', () => {
    const big = [['9007199254740993'], ['9007199254740992'], ['-5'], ['10'], ['9'], ['-3']];
    const order = rowOrder([{ key: 0, dir: 'asc' }], [NUM], big);
    expect(order.map(i => big[i][0])).toEqual([
      '-5', '-3', '9', '10', '9007199254740992', '9007199254740993',
    ]);
  });

  test('a sort on a column the result does not have is ignored', () => {
    expect(rowOrder([{ key: 9, dir: 'asc' }], columns, rows)).toBeNull();
  });

  test('does not touch the rows', () => {
    const before = JSON.stringify(rows);
    rowOrder([{ key: 1, dir: 'desc' }], columns, rows);
    expect(JSON.stringify(rows)).toBe(before);
  });

  test('10,000 rows by one key sort quickly, text, numbers as text and with two keys', () => {
    const cols = [col('n', -5), col('t', 12), col('k', 4)];
    const many = Array.from({ length: 10000 }, (_, r) => [
      `${(r * 7919) % 10007}${r % 13}`, `name ${(r * 31) % 977}`, r % 17 === 0 ? null : r % 50,
    ]);
    [
      [{ key: 0, dir: 'asc' }],
      [{ key: 1, dir: 'desc' }],
      [{ key: 2, dir: 'asc' }, { key: 1, dir: 'asc' }],
    ].forEach((sorts) => {
      const from = Date.now();
      const order = rowOrder(sorts, cols, many);
      const took = Date.now() - from;
      expect(order).toHaveLength(10000);
      expect(new Set(order).size).toBe(10000);
      // the aim is well under 100 ms; the bound leaves room for a loaded machine
      expect(took).toBeLessThan(1000);
    });
  });
});

describe('the shown columns and rows', () => {
  const columns = [col('a'), col('b'), col('c')];
  const rows = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  const view = { order: [2, 0, 1], sorts: [] };

  test('a plain view is every column in the result order, and not moved', () => {
    expect(plainView(3)).toEqual({ order: [0, 1, 2], sorts: [] });
    expect(isMoved(plainView(3))).toBe(false);
    expect(isMoved(plainView(0))).toBe(false);
  });

  test('a view with the order changed is moved', () => {
    expect(isMoved(view)).toBe(true);
    expect(isMoved({ order: [0, 2, 1], sorts: [] })).toBe(true);
    expect(isMoved({ order: [0, 1, 2], sorts: [{ key: 1, dir: 'asc' }] })).toBe(false);
  });

  test('shownColumns and shownRow follow the view', () => {
    expect(shownColumns(view, columns).map(c => c.name)).toEqual(['c', 'a', 'b']);
    expect(shownRow(view, rows[1])).toEqual([6, 4, 5]);
  });

  test('shownRows with no row order keeps the rows as they are, the columns in the view order', () => {
    expect(shownRows(view, rows, null)).toEqual([[3, 1, 2], [6, 4, 5], [9, 7, 8]]);
  });

  test('shownRows sorted: the rows in the row order, the columns in the view order', () => {
    expect(shownRows(view, rows, [2, 0, 1])).toEqual([[9, 7, 8], [3, 1, 2], [6, 4, 5]]);
  });

  test('the rows and the columns given are not changed', () => {
    shownRows(view, rows, [2, 1, 0]);
    expect(rows[0]).toEqual([1, 2, 3]);
    expect(view.order).toEqual([2, 0, 1]);
  });
});

describe('fitTexts', () => {
  const column = col('the name');

  test('the name comes first, then the cells', () => {
    expect(fitTexts(column, ['a', 'bb'], 40)).toEqual(['the name', 'bb', 'a']);
  });

  test('keeps the longest, never more than the limit', () => {
    const cells = Array.from({ length: 1000 }, (_, i) => 'x'.repeat(1 + (i % 100)));
    const texts = fitTexts(column, cells, 5);
    expect(texts).toHaveLength(6);
    expect(texts[1]).toHaveLength(100);
    expect(texts.slice(1).map(t => t.length)).toEqual([100, 99, 98, 97, 96]);
  });

  test('a text held twice takes one place', () => {
    const cells = [...Array(100).fill('same long text'), 'short', 'a bit longer'];
    expect(fitTexts(column, cells, 3)).toEqual(['the name', 'same long text', 'a bit longer', 'short']);
  });

  test('a wide character counts two', () => {
    expect(fitTexts(column, ['abcd', '中文中'], 1)).toEqual(['the name', '中文中']);
  });

  test('says what is drawn: NULL, the head of a clipped value with its ellipsis', () => {
    expect(fitTexts(column, [null], 3)).toEqual(['the name', 'NULL']);
    expect(fitTexts(column, [text('abc', 40000)], 3)).toEqual(['the name', 'abc…']);
    expect(fitTexts(column, [bin('ab', 1)], 3)).toEqual(['the name', '0xab']);
  });

  test('a limit of none gives the name alone, no cells give the name alone', () => {
    expect(fitTexts(column, ['a'], 0)).toEqual(['the name']);
    expect(fitTexts(column, [], 40)).toEqual(['the name']);
  });

  test('10,000 rows of one column are picked from quickly, and the widest is kept', () => {
    const cells = Array.from({ length: 10000 }, (_, r) => `value ${r}${r === 4321 ? ' widest of all' : ''}`);
    const from = Date.now();
    const texts = fitTexts(column, cells);
    const took = Date.now() - from;
    expect(texts).toHaveLength(41);
    expect(texts[1]).toBe('value 4321 widest of all');
    // the aim is well under 50 ms; the bound leaves room for a loaded machine
    expect(took).toBeLessThan(500);
  });
});

describe('U13: text sorts digits and Latin before CJK, whatever the process locale', () => {
  const words = ['王小明', 'apple', 'Banana', '短', "O'Brien", '10', '9'];
  const ASCENDING = ['9', '10', 'apple', 'Banana', "O'Brien", '王小明', '短'];
  const sortedWith = (module, dir) => {
    const rows = words.map(w => [w]);
    return module.rowOrder([{ key: 0, dir }], [col('t', 12)], rows).map(at => words[at]);
  };

  test('a zh-TW collator puts Han first, so the order below is not what the locale gives', () => {
    const zh = new Intl.Collator('zh-TW', { numeric: true, sensitivity: 'base' });
    expect(words.slice().sort(zh.compare)).not.toEqual(ASCENDING);
    expect(zh.compare('王小明', 'apple')).toBeLessThan(0);
  });

  test('ascending: the numbers by value, the Latin words by letter whatever the case, then CJK', () => {
    expect(sortedWith({ rowOrder }, 'asc')).toEqual(ASCENDING);
    expect(sortedWith({ rowOrder }, 'desc')).toEqual(ASCENDING.slice().reverse());
  });

  test('the same order when the default locale is zh-TW as the module is loaded', () => {
    const Real = Intl.Collator;
    const zhDefault = (locales, options) => new Real(locales === undefined ? 'zh-TW' : locales,
      options);
    let loaded;
    try {
      Intl.Collator = zhDefault;
      jest.isolateModules(() => {
        // eslint-disable-next-line global-require
        loaded = require('../src/lib/sqlconsole/grid_view');
      });
    } finally {
      Intl.Collator = Real;
    }
    expect(sortedWith(loaded, 'asc')).toEqual(ASCENDING);
    expect(sortedWith(loaded, 'desc')).toEqual(ASCENDING.slice().reverse());
  });
});

describe('U5: setSort gives one column a direction, or none', () => {
  const two = [{ key: 3, dir: 'asc' }, { key: 1, dir: 'asc' }];

  test('a column already second in a two-column sort keeps its place', () => {
    expect(setSort(two, 1, 'desc')).toEqual([{ key: 3, dir: 'asc' }, { key: 1, dir: 'desc' }]);
    expect(setSort(two, 3, 'desc')).toEqual([{ key: 3, dir: 'desc' }, { key: 1, dir: 'asc' }]);
  });

  test('a column not in the sort is added last, as a click on its mark adds it', () => {
    expect(setSort(two, 0, 'desc')).toEqual([...two, { key: 0, dir: 'desc' }]);
    expect(setSort([], 0, 'asc')).toEqual([{ key: 0, dir: 'asc' }]);
  });

  test('null takes the column out and leaves the others in their order', () => {
    expect(setSort(two, 3, null)).toEqual([{ key: 1, dir: 'asc' }]);
    expect(setSort(two, 7, null)).toEqual(two);
  });

  test('the sorts given are not changed', () => {
    const before = JSON.stringify(two);
    setSort(two, 1, 'desc');
    setSort(two, 3, null);
    expect(JSON.stringify(two)).toBe(before);
  });
});
