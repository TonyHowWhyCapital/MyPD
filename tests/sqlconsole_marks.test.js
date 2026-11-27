import { toUnits } from '../src/lib/sqlconsole/units';
import { parseUnitFile } from '../src/lib/sqlconsole/model';
import { failureMarks, MESSAGE_LENGTH } from '../src/lib/sqlconsole/marks';

const text = 'SELECT 1;\nUPDATE people\n   SET name = nme\n WHERE id = 1;\nSELECT 3;';
const plan = {
  units: toUnits({ text }, 'mysql'),
  dialect: 'mysql',
  conn: {
    key: 'c1', name: 'local', host: '127.0.0.1', database: 'app',
  },
  database: '',
  maxRows: 1000,
  scope: 'all',
  text,
};
const rowsFile = index => JSON.stringify({
  index,
  ms: 1,
  cancelled: false,
  items: [{
    kind: 'rows', no: 1, columns: [{ name: 'a', typeName: 'INT', jdbcType: 4 }], rows: [[1]], cut: null,
  }],
});
const errorFile = (index, error) => JSON.stringify({
  index,
  ms: 3,
  cancelled: false,
  items: [{ kind: 'error', code: 'SQL_ERROR', message: 'Unknown column', ...error }],
});
const units = (error) => {
  const second = plan.units[1];
  return [
    parseUnitFile(rowsFile(0), plan.units[0]),
    parseUnitFile(errorFile(1, error), second),
  ];
};

describe('failureMarks', () => {
  test('a place the database named is marked from its first character to its last', () => {
    const position = text.indexOf('nme') - plan.units[1].span.start;
    const { annotations, ranges } = failureMarks(plan, units({ position }), text);
    expect(ranges).toEqual([{
      startRow: 2, startColumn: 14, endRow: 2, endColumn: 17, wholeLine: false,
    }]);
    expect(annotations).toEqual([{
      row: 2, column: 14, text: 'Unknown column', type: 'error',
    }]);
  });

  test('a failure with no place marks the whole first line of its unit', () => {
    const { annotations, ranges } = failureMarks(plan, units({}), text);
    expect(ranges).toEqual([{
      startRow: 1, startColumn: 0, endRow: 1, endColumn: 0, wholeLine: true,
    }]);
    expect(annotations).toHaveLength(1);
    expect(annotations[0].row).toBe(1);
  });

  test('only the line the database named is marked when it named just a line', () => {
    const { ranges } = failureMarks(plan, units({ position: 16, lineOnly: true }), text);
    expect(ranges[0]).toEqual({
      startRow: 2, startColumn: 2, endRow: 2, endColumn: 17, wholeLine: false,
    });
  });

  test('another text in the editor means no marks', () => {
    const empty = { annotations: [], ranges: [] };
    expect(failureMarks(plan, units({}), `${text} `)).toEqual(empty);
    expect(failureMarks(plan, units({}), text.replace('SELECT 3', 'SELECT 4'))).toEqual(empty);
  });

  test('a plan without its text has no marks', () => {
    const { text: dropped, ...bare } = plan;
    expect(failureMarks(bare, units({}), text)).toEqual({ annotations: [], ranges: [] });
    expect(failureMarks(null, [], text)).toEqual({ annotations: [], ranges: [] });
  });

  test('a run that went well has no marks, and neither has a unit that was only stopped', () => {
    const stopped = JSON.stringify({
      index: 1, ms: 5, cancelled: true, items: [],
    });
    expect(failureMarks(plan, [parseUnitFile(rowsFile(0), plan.units[0])], text).ranges).toEqual([]);
    expect(failureMarks(plan, [parseUnitFile(stopped, plan.units[1])], text).ranges).toEqual([]);
  });

  test('every error of a unit is marked, and a long message is cut', () => {
    const long = 'x'.repeat(MESSAGE_LENGTH + 50);
    const file = JSON.stringify({
      index: 1,
      ms: 1,
      cancelled: false,
      items: [
        { kind: 'error', code: 'SQL_ERROR', message: long },
        { kind: 'error', code: 'SQL_ERROR', message: 'second' },
      ],
    });
    const { annotations } = failureMarks(plan, [parseUnitFile(file, plan.units[1])], text);
    expect(annotations.map(a => a.text.length)).toEqual([MESSAGE_LENGTH, 6]);
    expect(annotations[0].text.endsWith('…')).toBe(true);
  });

  test('offsets of a selection run still land on the editor lines', () => {
    const base = text.indexOf('UPDATE');
    const selected = toUnits({ text: text.slice(base), base, baseLine: 2 }, 'mysql');
    const selectionPlan = { ...plan, units: selected, scope: 'selection' };
    const file = errorFile(0, { position: selected[0].sql.indexOf('nme') });
    const { ranges } = failureMarks(selectionPlan, [parseUnitFile(file, selected[0])], text);
    expect(ranges[0]).toMatchObject({ startRow: 2, startColumn: 14, endColumn: 17 });
  });
});
