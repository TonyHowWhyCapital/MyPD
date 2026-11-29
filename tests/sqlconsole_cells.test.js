import {
  copyText, displayCell, rowText, resultText, exportMatrix, measureColumns,
} from '../src/lib/sqlconsole/cells';
import { toCsv } from '../src/lib/grid_export';

const col = (name, jdbcType = 12) => ({ name, typeName: '', jdbcType });
const hex = (n, bytes) => ({ clipped: 'ab'.repeat(bytes).slice(0, 2 * n), length: bytes, binary: true });

describe('the text of a cell', () => {
  test('U12: NULL is dim NULL in the grid and NULL in a copy, an empty text is empty in both', () => {
    expect(displayCell(null)).toMatchObject({ text: 'NULL', kind: 'null', align: 'left' });
    expect(copyText(null)).toBe('NULL');
    expect(copyText(undefined)).toBe('NULL');
    expect(copyText('')).toBe('');
  });

  test('numbers are right-aligned, and so is a big integer the driver sent as text', () => {
    expect(displayCell(42)).toMatchObject({ text: '42', kind: 'number', align: 'right' });
    expect(displayCell('9223372036854775807', col('id', -5)))
      .toMatchObject({ kind: 'number', align: 'right' });
    expect(displayCell('9223372036854775807', col('name', 12)))
      .toMatchObject({ kind: 'text', align: 'left' });
  });

  test('booleans read true and false', () => {
    expect(displayCell(true)).toMatchObject({ text: 'true', kind: 'boolean' });
    expect(copyText(false)).toBe('false');
  });

  test('a clipped text shows its head and an ellipsis, and says how long the whole is', () => {
    const cell = { clipped: 'abc', length: 40000, binary: false };
    expect(displayCell(cell)).toMatchObject({
      text: 'abc…', full: 'abc', partial: true, length: 40000,
    });
    expect(copyText(cell)).toBe('abc');
  });

  test('binary is hex after 0x, with an ellipsis only when bytes are missing', () => {
    expect(displayCell(hex(2, 2))).toMatchObject({ text: '0xabab', kind: 'binary', partial: false });
    expect(displayCell(hex(2, 9))).toMatchObject({ text: '0xabab…', partial: true, length: 9 });
  });

  test('an empty string is not NULL', () => {
    expect(displayCell('')).toMatchObject({ text: '', kind: 'text' });
  });
});

describe('tab separated text', () => {
  const columns = [col('id', 4), col('note')];
  const rows = [[1, 'plain'], [2, null], [3, 'a\tb'], [4, 'line\nbreak'], [5, 'say "hi"']];

  test('U12: a row is its cells joined by tabs, NULL written NULL and never quoted', () => {
    expect(rowText(rows[0])).toBe('1\tplain');
    expect(rowText(rows[1])).toBe('2\tNULL');
    expect(rowText([null, '', null])).toBe('NULL\t\tNULL');
  });

  test('a cell holding a tab, a newline or a quote is quoted so it pastes as one cell', () => {
    expect(rowText(rows[2])).toBe('3\t"a\tb"');
    expect(rowText(rows[3])).toBe('4\t"line\nbreak"');
    expect(rowText(rows[4])).toBe('5\t"say ""hi"""');
  });

  test('the whole result has a header line first', () => {
    expect(resultText(columns, rows.slice(0, 2))).toBe('id\tnote\n1\tplain\n2\tNULL');
    expect(resultText([col('a\tb')], [])).toBe('"a\tb"');
  });

});

describe('the export matrix', () => {
  test('U12: a NULL is still an empty field in a file, unlike a copy', () => {
    expect(exportMatrix([col('a'), col('b')], [[null, '']])).toEqual([['a', 'b'], ['', '']]);
  });

  test('headers first, numbers stay numbers, the rest is text', () => {
    const matrix = exportMatrix([col('id', 4), col('b'), col('c')],
      [[1, null, { clipped: 'xy', length: 9, binary: false }], [2, true, hex(1, 1)]]);
    expect(matrix).toEqual([['id', 'b', 'c'], [1, '', 'xy…'], [2, 'true', '0xab']]);
  });

  test('it is what toCsv takes, and a quote or a line break is escaped there', () => {
    const csv = toCsv(exportMatrix([col('t')], [['a,"b"'], ['x\ny']]));
    expect(csv).toBe('﻿t\r\n"a,""b"""\r\n"x\ny"\r\n');
  });

  test('a value that was cut says so in the file, a whole one does not', () => {
    expect(exportMatrix([col('t'), col('b')], [
      [{ clipped: 'abc', length: 5, binary: false }, { clipped: '00ff', length: 2, binary: true }],
      [{ clipped: 'abc', length: 3, binary: false }, { clipped: '00', length: 2, binary: true }],
    ]).slice(1)).toEqual([['abc…', '0x00ff'], ['abc', '0x00…']]);
  });
});

describe('column widths', () => {
  test('short names get the least width, long values the most', () => {
    const widths = measureColumns([col('a'), col('b')], [['x', 'y'.repeat(500)]]);
    expect(widths).toEqual([60, 420]);
  });

  test('a wide character counts double', () => {
    const [latin, cjk] = measureColumns([col('x'), col('y')], [['a'.repeat(10), '字'.repeat(10)]]);
    expect(latin).toBe(10 * 7.5 + 26);
    expect(cjk).toBe(20 * 7.5 + 26);
  });

  test('the header counts with room for its sort mark, and so does NULL', () => {
    expect(measureColumns([col('a_long_column_name')], [])[0]).toBe(Math.ceil((18 + 3) * 7.5) + 26);
    expect(measureColumns([col('a')], [[null]])[0]).toBe(60);
  });

  test('a name as long as the values is not the one cut when its mark shows', () => {
    const [width] = measureColumns([col('active')], [['false!']]);
    expect(width).toBeGreaterThan(6 * 7.5 + 26);
  });

  test('only the first 200 rows are measured', () => {
    const rows = Array.from({ length: 300 }, (_, i) => [i < 200 ? 'a' : 'a'.repeat(50)]);
    expect(measureColumns([col('c')], rows)).toEqual([60]);
  });

  test('a clipped value of 32768 characters is measured by its head', () => {
    const cell = { clipped: 'x'.repeat(32768), length: 40000, binary: false };
    expect(measureColumns([col('c')], [[cell]])).toEqual([420]);
  });
});
