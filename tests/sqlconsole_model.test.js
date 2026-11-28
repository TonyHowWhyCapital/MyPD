import { toUnits } from '../src/lib/sqlconsole/units';
import {
  closeRun, initialResultTab, parseUnitFile, resultSets, summaryRows, unitStatus,
} from '../src/lib/sqlconsole/model';

const editor = '-- report\nSELECT id, name\n  FROM people;\nUPDATE people SET name = nme;\nSELECT 3;';
const plan = {
  units: toUnits({ text: editor }, 'mysql'),
  dialect: 'mysql',
  conn: {
    key: 'c1', name: 'local', host: '127.0.0.1', database: 'app',
  },
  database: '',
  maxRows: 1000,
  scope: 'all',
};
const [first, second, third] = plan.units;
const file = (index, items, more = {}) => JSON.stringify({
  index, items, ms: 12, cancelled: false, ...more,
});
const rowsItem = (no, rows, cut = null) => ({
  kind: 'rows',
  no,
  columns: [
    {
      name: 'id', typeName: 'INT', jdbcType: 4, auto: true, readOnly: false,
    },
    {
      name: 'name', typeName: 'VARCHAR', jdbcType: 12, auto: false, readOnly: false,
    },
  ],
  rows,
  cut,
});
const done = (index, items) => parseUnitFile(file(index, items), plan.units[index]);

describe('parseUnitFile', () => {
  test('reads every kind of item the tool writes', () => {
    const clipped = { clipped: 'abc', length: 40000, binary: false };
    const bytes = { clipped: '00ff', length: 2, binary: true };
    const unit = parseUnitFile(file(0, [
      { kind: 'message', text: 'starting', sqlState: 'S0001', code: 0 },
      rowsItem(1, [[1, 'Ann'], [2, null], [3, clipped], [true, bytes]], 'rows'),
      { kind: 'count', count: 7 },
      { kind: 'elided', counts: 5, messages: 2, results: 1 },
    ]), first);
    expect(unit).toEqual({
      index: 0,
      ms: 12,
      cancelled: false,
      items: [
        {
          kind: 'message', text: 'starting', sqlState: 'S0001', code: 0,
        },
        rowsItem(1, [[1, 'Ann'], [2, null], [3, clipped], [true, bytes]], 'rows'),
        { kind: 'count', count: 7 },
        {
          kind: 'elided', counts: 5, messages: 2, results: 1,
        },
      ],
    });
  });

  test('reads auto and readOnly as false when the tool does not say them or says anything but true', () => {
    const item = rowsItem(1, [[1, 'a']]);
    item.columns = [{ name: 'a', typeName: 'INT', jdbcType: 4 }, { name: 'b', auto: 'yes', readOnly: 1 },
      { name: 'c', readOnly: true }];
    item.rows = [[1, 2, 3]];
    const unit = parseUnitFile(file(0, [item]), first);
    expect(unit.items[0].columns.map(c => [c.auto, c.readOnly])).toEqual([[false, false],
      [false, false], [false, true]]);
  });

  test('a place inside the unit becomes a place in the editor', () => {
    const position = second.sql.indexOf('nme');
    const unit = parseUnitFile(file(1, [{
      kind: 'error', code: 'COLUMN_MISSING', message: "Unknown column 'nme'", sqlState: '42S22', dbCode: 1054, position,
    }]), second);
    const [error] = unit.items;
    expect(error).toMatchObject({
      kind: 'error', code: 'COLUMN_MISSING', message: "Unknown column 'nme'", sqlState: '42S22', dbCode: 1054, line: 4,
    });
    expect(editor.slice(error.at.start, error.at.end)).toBe('nme');
  });

  test('when the database names only a line, the place is that line', () => {
    const unit = parseUnitFile(file(0, [{
      kind: 'error', code: 'SQL_SYNTAX', message: 'near FROM', position: first.sql.indexOf('  FROM'), lineOnly: true, line: 2,
    }]), first);
    const [error] = unit.items;
    expect(editor.slice(error.at.start, error.at.end)).toBe('  FROM people');
    expect(error.line).toBe(3);
  });

  test('a place that is no word marks the one character there', () => {
    const position = first.sql.indexOf(',');
    const unit = parseUnitFile(file(0, [{
      kind: 'error', code: 'SQL_SYNTAX', message: 'near ","', position,
    }]), first);
    expect(unit.items[0].at).toEqual({ start: first.span.start + position, end: first.span.start + position + 1 });
  });

  test('a place at the very end of the unit marks its last character', () => {
    const unit = parseUnitFile(file(2, [{
      kind: 'error', code: 'SQL_SYNTAX', message: 'incomplete input', position: third.sql.length,
    }]), third);
    expect(unit.items[0].at).toEqual({ start: third.span.end - 1, end: third.span.end });
  });

  test('an error without a place has none, and a line outside the unit is not believed', () => {
    const [plain, far] = parseUnitFile(file(2, [
      { kind: 'error', code: 'DB_ERROR', message: 'deadlock' },
      {
        kind: 'error', code: 'DB_ERROR', message: 'in a procedure', line: 57, position: 900,
      },
    ]), third).items;
    expect(plain).toEqual({
      kind: 'error', code: 'DB_ERROR', message: 'deadlock', sqlState: '', dbCode: 0, at: null, line: null,
    });
    expect(far).toMatchObject({ at: null, line: null });
  });

  test.each([
    ['half a file', '{"index":0,"items":[{"kind":"count","cou'],
    ['no JSON at all', ''],
    ['another shape', '[1, 2]'],
    ['the file of another unit', file(1, [])],
    ['an item of an unknown kind', file(0, [{ kind: 'constructor' }])],
    ['a row that does not fit its columns', file(0, [rowsItem(1, [[1]])])],
    ['a value that is no value', file(0, [rowsItem(1, [[1, { text: 'x' }]])])],
    ['a count that is no number', file(0, [{ kind: 'count', count: '7' }])],
  ])('%s becomes a failed unit instead of an exception', (name, text) => {
    const unit = parseUnitFile(text, first);
    expect(unit).toMatchObject({ index: 0, cancelled: false, items: [{ kind: 'error', code: 'TOOL_FAILED' }] });
    expect(unitStatus(unit)).toBe('failed');
  });
});

describe('the status of a unit', () => {
  test('an error makes it failed whatever else it holds, a stop makes it cancelled', () => {
    const error = { kind: 'error', code: 'X', message: 'x' };
    expect(unitStatus(done(0, [{ kind: 'count', count: 1 }]))).toBe('done');
    expect(unitStatus(done(0, [{ kind: 'count', count: 1 }, error]))).toBe('failed');
    expect(unitStatus(parseUnitFile(file(0, [], { cancelled: true }), first))).toBe('cancelled');
    expect(unitStatus(parseUnitFile(file(0, [error], { cancelled: true }), first))).toBe('failed');
  });
});

describe('closeRun', () => {
  const ok = [done(0, [rowsItem(1, [[1, 'Ann']])]), done(1, [{ kind: 'count', count: 2 }]), done(2, [])];
  const failing = done(1, [{ kind: 'error', code: 'COLUMN_MISSING', message: 'no nme' }]);

  test('the tool said how it ended', () => {
    expect(closeRun(plan, ok, { end: 'completed' }, null)).toEqual({ units: ok, stop: { reason: 'completed' } });
    expect(closeRun(plan, [ok[0], failing], { end: 'failed' }, null))
      .toEqual({ units: [ok[0], failing], stop: { reason: 'failed', unit: 1 } });
    expect(closeRun(plan, [ok[0]], { end: 'cancelled' }, null))
      .toEqual({ units: [ok[0]], stop: { reason: 'cancelled' } });
  });

  test('nothing reached the database: the run was refused with the reason of the tool', () => {
    const error = { code: 'LOGIN_FAILED', message: 'Login failed for user' };
    expect(closeRun(plan, [], { error }, null)).toEqual({ units: [], stop: { reason: 'refused', error } });
  });

  test('a tool ended while a unit was at work leaves that unit cancelled, not "not run"', () => {
    const closed = closeRun(plan, [ok[0]], { error: { code: 'CANCELLED', message: 'Cancelled' } }, { ms: 4200 });
    expect(closed.stop).toEqual({ reason: 'cancelled' });
    expect(closed.units).toEqual([ok[0], {
      index: 1, ms: 4200, items: [], cancelled: true,
    }]);
  });

  test('a tool ended before its first unit began cancels the run with no unit', () => {
    expect(closeRun(plan, [], { error: { code: 'CANCELLED', message: 'Cancelled' } }, null))
      .toEqual({ units: [], stop: { reason: 'cancelled' } });
  });

  test('a tool that broke down in the middle fails the unit it was at', () => {
    const error = { code: 'TOOL_FAILED', message: 'java.lang.OutOfMemoryError' };
    const closed = closeRun(plan, [ok[0]], { error }, { ms: 900 });
    expect(closed.stop).toEqual({ reason: 'failed', unit: 1 });
    expect(closed.units[1]).toMatchObject({
      index: 1, ms: 900, cancelled: false, items: [{ kind: 'error', code: 'TOOL_FAILED', message: 'java.lang.OutOfMemoryError' }],
    });
    expect(closeRun(plan, [], { error }, { ms: 5 }).stop).toEqual({ reason: 'failed', unit: 0 });
  });

  test('a tool that says it is done without telling what a unit did fails that unit', () => {
    const closed = closeRun(plan, [ok[0]], { end: 'completed' }, null);
    expect(closed.stop).toEqual({ reason: 'failed', unit: 1 });
    expect(closed.units[1].items).toMatchObject([{ kind: 'error', code: 'TOOL_FAILED' }]);
  });
});

describe('summaryRows', () => {
  const brief = rows => rows.map(r => [r.unit, r.kind, r.status]);

  test('one row for each thing a unit did, in the order it happened', () => {
    const units = [
      done(0, [{ kind: 'message', text: 'hello' }, rowsItem(1, [[1, 'Ann'], [2, 'Bo']], 'rows'), { kind: 'count', count: 5 }]),
      done(1, []),
      done(2, [{
        kind: 'elided', counts: 3, messages: 0, results: 0,
      }]),
    ];
    const rows = summaryRows(plan, units, { reason: 'completed' });
    expect(brief(rows)).toEqual([
      [0, 'message', 'info'], [0, 'rows', 'done'], [0, 'count', 'done'], [1, 'unit', 'done'], [2, 'elided', 'info'],
    ]);
    expect(rows[0]).toMatchObject({
      first: true, ms: 12, text: 'hello', span: first.span, line: 2,
    });
    expect(rows[1]).toMatchObject({
      first: false, ms: null, rowsReturned: 2, rowsAffected: null, resultNo: 1, cut: 'rows',
    });
    expect(rows[2]).toMatchObject({ rowsReturned: null, rowsAffected: 5, resultNo: null });
    expect(rows[3]).toMatchObject({
      first: true, ms: 12, text: '', span: second.span,
    });
    expect(rows[4].elided).toEqual({ counts: 3, messages: 0, results: 0 });
    expect(new Set(rows.map(r => r.key)).size).toBe(rows.length);
  });

  test('a failure in a batch comes after what the batch did before it; later units were not run', () => {
    const position = second.sql.indexOf('nme');
    const units = [done(0, [rowsItem(1, [])]), done(1, [
      { kind: 'count', count: 1 },
      {
        kind: 'error', code: 'COLUMN_MISSING', message: 'no nme', position,
      },
    ])];
    const rows = summaryRows(plan, units, { reason: 'failed', unit: 1 });
    expect(brief(rows)).toEqual([[0, 'rows', 'done'], [1, 'count', 'done'], [1, 'error', 'failed'], [2, 'unit', 'notRun']]);
    expect(rows[2]).toMatchObject({ text: 'no nme', code: 'COLUMN_MISSING', line: 4 });
    expect(editor.slice(rows[2].at.start, rows[2].at.end)).toBe('nme');
    expect(rows[3]).toMatchObject({ first: true, ms: null, span: third.span });
  });

  test('a stopped unit keeps what it had and says that it was stopped', () => {
    const stopped = parseUnitFile(file(0, [rowsItem(1, [[1, 'Ann']])], { cancelled: true }), first);
    expect(brief(summaryRows(plan, [stopped], { reason: 'cancelled' })))
      .toEqual([[0, 'rows', 'done'], [0, 'unit', 'cancelled'], [1, 'unit', 'notRun'], [2, 'unit', 'notRun']]);
    const empty = parseUnitFile(file(0, [], { cancelled: true }), first);
    expect(brief(summaryRows(plan, [empty], { reason: 'cancelled' }))[0]).toEqual([0, 'unit', 'cancelled']);
  });

  test('while the run goes on, the unit at work is running and the ones behind it wait', () => {
    expect(brief(summaryRows(plan, [], null)))
      .toEqual([[0, 'unit', 'running'], [1, 'unit', 'waiting'], [2, 'unit', 'waiting']]);
    expect(brief(summaryRows(plan, [done(0, [{ kind: 'count', count: 1 }])], null)))
      .toEqual([[0, 'count', 'done'], [1, 'unit', 'running'], [2, 'unit', 'waiting']]);
  });

  test('a run that was refused shows every unit as not run', () => {
    const stop = { reason: 'refused', error: { code: 'JAVA_NOT_FOUND', message: 'Java was not found' } };
    expect(brief(summaryRows(plan, [], stop))).toEqual([[0, 'unit', 'notRun'], [1, 'unit', 'notRun'], [2, 'unit', 'notRun']]);
  });
});

describe('result sets', () => {
  const units = [
    done(0, [rowsItem(1, [[1, 'Ann']]), { kind: 'count', count: 1 }, rowsItem(2, [])]),
    done(1, []),
    done(2, [rowsItem(3, [[9, 'Zed']])]),
  ];
  const outcome = stop => ({
    plan, startedAt: 0, ms: 40, units, stop,
  });

  test('are listed by their number with the unit they came from', () => {
    expect(resultSets(units).map(r => [r.unit, r.item.no, r.item.rows.length])).toEqual([[0, 1, 1], [0, 2, 0], [2, 3, 1]]);
    expect(resultSets([])).toEqual([]);
  });

  test('a run that reached its end opens its first result set, any other the summary', () => {
    expect(initialResultTab(outcome({ reason: 'completed' }))).toBe(1);
    expect(initialResultTab(outcome({ reason: 'failed', unit: 2 }))).toBe('summary');
    expect(initialResultTab(outcome({ reason: 'cancelled' }))).toBe('summary');
    expect(initialResultTab({ ...outcome({ reason: 'completed' }), units: [done(1, [{ kind: 'count', count: 2 }])] })).toBe('summary');
  });
});
