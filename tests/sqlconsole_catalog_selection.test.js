import {
  NONE, only, pick, pickedRows, pointAt,
} from '../src/lib/sqlconsole/catalog/selection';

const rows = ['a', 'b', 'c', 'd'].map(id => ({ id }));
const ids = selection => [...selection.ids];

describe('the selection of the database tree', () => {
  test('Shift with nothing picked before picks the row alone and starts the range there', () => {
    const one = pick(NONE, rows, 'c', { range: true });
    expect(ids(one)).toEqual(['c']);
    expect(ids(pick(one, rows, 'a', { range: true }))).toEqual(['a', 'b', 'c']);
  });

  test('a range from a row the search hid picks the row clicked alone', () => {
    expect(ids(pick(only('gone'), rows, 'b', { range: true }))).toEqual(['b']);
  });

  test('a right click on a picked row keeps the others, on another row picks that one', () => {
    const two = pick(only('a'), rows, 'c', { toggle: true });
    expect(ids(pointAt(two, 'c'))).toEqual(['a', 'c']);
    expect(ids(pointAt(two, 'b'))).toEqual(['b']);
  });

  test('a drag carries the picked rows that are shown, in the order shown', () => {
    const picked = { cursor: 'a', anchor: 'a', ids: new Set(['d', 'a', 'hidden']) };
    expect(pickedRows(picked, rows, rows[3]).map(r => r.id)).toEqual(['a', 'd']);
    expect(pickedRows(picked, rows, rows[1]).map(r => r.id)).toEqual(['b']);
  });
});
