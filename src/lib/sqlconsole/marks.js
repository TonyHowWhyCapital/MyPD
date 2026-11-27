// Where a run that failed shows in the editor. Pure: editor.js applies the result to ace.
//
// The spans of a plan are offsets into the editor text the plan was built from (plan.text).
// A mark is only right while that text is still the one in the editor, so with any other text
// there are no marks: the first edit takes them away.
//
// Marks = {annotations: [{row, column, text, type: 'error'}],
//          ranges: [{startRow, startColumn, endRow, endColumn, wholeLine}]}
//   rows and columns count from 0, as ace wants them
//   range     the place the database named; else the whole first line of the unit
//   text      the message of the database, at most MESSAGE_LENGTH characters

import { unitStatus } from './model';

export const MESSAGE_LENGTH = 300;

const NONE = { annotations: [], ranges: [] };

// {row, column} of an offset in `text`
const positionOf = (text, offset) => {
  const before = text.slice(0, offset);
  const row = (before.match(/\n/g) || []).length;
  return { row, column: offset - (before.lastIndexOf('\n') + 1) };
};

const clip = message => (message.length > MESSAGE_LENGTH
  ? `${message.slice(0, MESSAGE_LENGTH - 1)}…` : message);

// plan: the RunPlan, with `text`, the editor text it was built from
// units: the UnitOutcomes of the run
// text: the editor text now
export const failureMarks = (plan, units, text) => {
  if (!plan || typeof plan.text !== 'string' || plan.text !== text) {
    return NONE;
  }
  const annotations = [];
  const ranges = [];
  units.filter(outcome => unitStatus(outcome) === 'failed').forEach((outcome) => {
    const unit = plan.units[outcome.index];
    outcome.items.filter(item => item.kind === 'error').forEach((item) => {
      let range;
      if (item.at) {
        const from = positionOf(text, item.at.start);
        const to = positionOf(text, item.at.end);
        range = {
          startRow: from.row,
          startColumn: from.column,
          endRow: to.row,
          endColumn: to.column,
          wholeLine: false,
        };
      } else {
        const row = Math.max(0, (item.line || unit.line) - 1);
        range = {
          startRow: row, startColumn: 0, endRow: row, endColumn: 0, wholeLine: true,
        };
      }
      ranges.push(range);
      annotations.push({
        row: range.startRow, column: range.startColumn, text: clip(item.message), type: 'error',
      });
    });
  });
  return { annotations, ranges };
};
