// What a run of the query tab did, as the summary and the grids read it. Pure.
//
// The Java tool writes one file per unit (mypd.SqlRunFile). parseUnitFile is the only place
// that reads that JSON; past it there are only these shapes:
//
// Span        = {start, end}, offsets into the editor text
// Cell        = null | string | number | boolean | {clipped, length, binary}
//                 text longer than the tool keeps: `clipped` is its start, `length` its characters
//                 bytes (binary: true), always in this form: `clipped` is the hex of the first
//                 bytes, `length` the bytes; nothing is missing when clipped.length === 2 * length
// Item        = {kind: 'rows', no, columns: [{name, typeName, jdbcType}], rows: Cell[][], cut}
//                 no: the number of the result set in the run, from 1
//                 cut: null | 'rows' (more rows than the limit) | 'budget' (the run had read
//                 as much row text as it keeps)
//             | {kind: 'count', count}                      rows affected
//             | {kind: 'message', text, sqlState, code}     PRINT, NOTICE, any warning
//             | {kind: 'error', code, message, sqlState, dbCode, at: Span | null, line}
//                 at: the place the database named; line: its editor line, or null
//             | {kind: 'elided', counts, messages, results} what a unit did past its 1000 items
// UnitOutcome = {index, ms, items: Item[], cancelled}
// Stop        = {reason: 'completed'} | {reason: 'failed', unit} | {reason: 'cancelled'}
//             | {reason: 'refused', error: {code, message}}
//                 refused: nothing reached the database as SQL (no Java, no driver, no login)
// RunOutcome  = {plan, startedAt, ms, units: UnitOutcome[], stop}
//                 units: those that were begun, in order; the others are
//                 plan.units.slice(units.length)
// RunPlan     = {units: Unit[], dialect, conn: {key, name, host, database}, database, maxRows,
//                scope: 'selection' | 'all' | 'object', text: string | null, subject}
//                 no user name and no password: the connection itself goes to startRun apart
//                 object: a run from the database tree. `text` is null (the spans are not
//                 offsets into the editor, so nothing is marked or selected there) and `subject`
//                 is the ObjectRef the rows are of, never a credential; null otherwise

import { lineBreaks } from './units';

export const MAX_ROWS_CHOICES = [100, 1000, 10000];
export const DEFAULT_MAX_ROWS = 1000;

export const TOOL_FAILED = 'TOOL_FAILED';

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isCount = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const need = (ok) => {
  if (!ok) {
    throw new Error('not a unit file');
  }
};

const errorItem = (code, message) => ({
  kind: 'error', code, message, sqlState: '', dbCode: 0, at: null, line: null,
});

const cell = (v) => {
  if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
    return v;
  }
  need(isObject(v) && typeof v.clipped === 'string' && isCount(v.length));
  return { clipped: v.clipped, length: v.length, binary: v.binary === true };
};

// The word at the place the database named, or its whole line when only the line is known
const placeOf = (unit, position, lineOnly) => {
  const { sql } = unit;
  const from = Math.min(position, sql.length - 1);
  const rest = sql.slice(from);
  const length = lineOnly ? rest.search(/\r?\n|$/) : /^[\w$#@\u0080-\uffff]*/.exec(rest)[0].length;
  return { start: unit.span.start + from, end: unit.span.start + from + Math.max(1, length) };
};

const READERS = {
  rows: (item) => {
    need(Number.isInteger(item.no) && item.no > 0 && Array.isArray(item.columns)
      && Array.isArray(item.rows) && [null, 'rows', 'budget'].includes(item.cut));
    const columns = item.columns.map((c) => {
      need(isObject(c) && typeof c.name === 'string');
      return { name: c.name, typeName: `${c.typeName || ''}`, jdbcType: Number(c.jdbcType) || 0 };
    });
    const rows = item.rows.map((row) => {
      need(Array.isArray(row) && row.length === columns.length);
      return row.map(cell);
    });
    return {
      kind: 'rows', no: item.no, columns, rows, cut: item.cut,
    };
  },
  count: (item) => {
    need(isCount(item.count));
    return { kind: 'count', count: item.count };
  },
  message: (item) => {
    need(typeof item.text === 'string');
    return {
      kind: 'message', text: item.text, sqlState: `${item.sqlState || ''}`, code: Number(item.code) || 0,
    };
  },
  error: (item, unit) => {
    need(typeof item.message === 'string');
    const known = Number.isInteger(item.position) && item.position >= 0
      && item.position <= unit.sql.length && unit.sql.length > 0;
    const lines = lineBreaks(unit.sql, 0, unit.sql.length) + 1;
    let line = null;
    if (Number.isInteger(item.line) && item.line >= 1 && item.line <= lines) {
      line = unit.line + item.line - 1;
    } else if (known) {
      line = unit.line + lineBreaks(unit.sql, 0, item.position);
    }
    return {
      kind: 'error',
      code: `${item.code || 'DB_ERROR'}`,
      message: item.message,
      sqlState: `${item.sqlState || ''}`,
      dbCode: Number(item.dbCode) || 0,
      at: known ? placeOf(unit, item.position, item.lineOnly === true) : null,
      line,
    };
  },
  elided: (item) => {
    need(isCount(item.counts) && isCount(item.messages) && isCount(item.results));
    return {
      kind: 'elided', counts: item.counts, messages: item.messages, results: item.results,
    };
  },
};

// json: the text of the file of one unit; unit: the unit of the plan it belongs to.
// -> UnitOutcome. Never throws: a file that is not what the tool writes becomes a unit with one
// error of code TOOL_FAILED, so the run still shows.
export const parseUnitFile = (json, unit) => {
  try {
    const data = JSON.parse(json);
    need(isObject(data) && data.index === unit.index && isCount(data.ms)
      && Array.isArray(data.items));
    return {
      index: unit.index,
      ms: data.ms,
      items: data.items.map((item) => {
        need(isObject(item) && Object.prototype.hasOwnProperty.call(READERS, item.kind));
        return READERS[item.kind](item, unit);
      }),
      cancelled: data.cancelled === true,
    };
  } catch (e) {
    return {
      index: unit.index,
      ms: 0,
      items: [errorItem(TOOL_FAILED, 'The result of this statement could not be read')],
      cancelled: false,
    };
  }
};

// 'failed' | 'cancelled' | 'done'. Derived, never stored: a unit cannot be done and hold an error.
export const unitStatus = (unit) => {
  if (unit.items.some(item => item.kind === 'error')) {
    return 'failed';
  }
  return unit.cancelled ? 'cancelled' : 'done';
};

// How a run ended, once the tool is gone.
//   units  the outcomes read from its files
//   tool   {end} as the tool said, or {error: {code, message}} when it gave no result
//   begun  {ms} when the first unit without an outcome had been started, else null
// -> {units, stop}. A unit that was at work when the tool was ended or broke down gets an
// outcome here, so the summary says where the run stopped instead of "not run".
export const closeRun = (plan, units, tool, begun) => {
  const next = plan.units[units.length];
  const { error } = tool;
  const stopped = error ? error.code === 'CANCELLED' : tool.end === 'cancelled';
  let all = units;
  if (error && !stopped && units.length === 0 && !begun) {
    return { units, stop: { reason: 'refused', error: { code: error.code, message: error.message } } };
  }
  if (next && stopped && begun) {
    all = units.concat({
      index: next.index, ms: begun.ms, items: [], cancelled: true,
    });
  } else if (next && !stopped && !units.some(unit => unitStatus(unit) === 'failed')) {
    // the tool broke down, or said it was done without telling what this unit did
    all = units.concat({
      index: next.index,
      ms: begun ? begun.ms : 0,
      items: [error ? errorItem(error.code, error.message)
        : errorItem(TOOL_FAILED, 'The result of this statement could not be read')],
      cancelled: false,
    });
  }
  const failed = all.find(unit => unitStatus(unit) === 'failed');
  if (failed) {
    return { units: all, stop: { reason: 'failed', unit: failed.index } };
  }
  return { units: all, stop: { reason: stopped ? 'cancelled' : 'completed' } };
};

const summaryRow = (unit, more) => ({
  key: `${unit.index}`,
  unit: unit.index,
  span: unit.span,
  line: unit.line,
  first: false,
  kind: 'unit',
  status: 'done',
  rowsReturned: null,
  rowsAffected: null,
  ms: null,
  resultNo: null,
  cut: null,
  text: '',
  code: '',
  at: null,
  elided: null,
  ...more,
});

const ITEM_ROWS = {
  rows: item => ({
    status: 'done', rowsReturned: item.rows.length, resultNo: item.no, cut: item.cut,
  }),
  count: item => ({ status: 'done', rowsAffected: item.count }),
  message: item => ({ status: 'info', text: item.text }),
  error: (item, unit) => ({
    status: 'failed', text: item.message, code: item.code, at: item.at, line: item.line || unit.line,
  }),
  elided: item => ({
    status: 'info', elided: { counts: item.counts, messages: item.messages, results: item.results },
  }),
};

// The execution summary, while the run goes on (stop: null) and after it, by the same rules.
// One row for each thing a unit did, in the order it happened, and one for a unit as a whole
// (kind 'unit') when it did nothing to list, was stopped, is at work or was never begun.
// Row: {key, unit, span, line, first, kind, status, rowsReturned, rowsAffected, ms, resultNo,
//       cut, text, code, at, elided}
//   unit, span, line  the unit of the plan (line: of an error, the line the database named)
//   first             the first row of its unit: the one that shows the number and the time
//   kind              'rows' | 'count' | 'message' | 'error' | 'elided' | 'unit'
//   status            'done' | 'info' | 'failed' | 'cancelled' | 'running' | 'waiting' | 'notRun'
//   text              the words of the database: a message or an error; else ''
export const summaryRows = (plan, units, stop) => {
  const rows = [];
  units.forEach((outcome) => {
    const unit = plan.units[outcome.index];
    const own = outcome.items.map((item, i) => summaryRow(unit, {
      key: `${unit.index}.${i}`, kind: item.kind, ...ITEM_ROWS[item.kind](item, unit),
    }));
    const status = unitStatus(outcome);
    if (own.length === 0 || status === 'cancelled') {
      own.push(summaryRow(unit, { status }));
    }
    own[0].first = true;
    own[0].ms = outcome.ms;
    rows.push(...own);
  });
  plan.units.slice(units.length).forEach((unit, i) => {
    const waiting = i === 0 ? 'running' : 'waiting';
    rows.push(summaryRow(unit, { first: true, status: stop ? 'notRun' : waiting }));
  });
  return rows;
};

// The result sets of a run in the order of their numbers: [{unit, item}]
export const resultSets = units => units.reduce((sets, unit) => sets.concat(
  unit.items.filter(item => item.kind === 'rows').map(item => ({ unit: unit.index, item })),
), []);

// What a finished run shows first: the number of its first result set when it ran to its end
// and has one, else 'summary'
export const initialResultTab = (outcome) => {
  const [first] = resultSets(outcome.units);
  return outcome.stop.reason === 'completed' && first ? first.item.no : 'summary';
};
