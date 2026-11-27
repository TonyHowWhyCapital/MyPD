// Editor text -> the units a run sends to the database, each in one Statement.execute. Pure.
//
// SQL Server takes a batch, the text between GO lines: control flow, variables and several
// result sets stay together, as in its own tools. Every other database takes one statement.
// MySQL's DELIMITER lines and `GO 5` repeat counts are not read: they reach the database and
// fail with its own message.
//
// Unit = {index, sql, span: {start, end}, line, oneSelect}
//   span       offsets into the editor text; sql === editorText.slice(span.start, span.end), so
//              a place the database reports inside the unit is an editor place by addition
//   line       the editor line of span.start, counted from 1
//   oneSelect  the unit is one SELECT and nothing else, so reading it may end at the row limit
//              without anything after it being lost (see mypd.SqlRun)

import { batchRanges, splitRanges, tokensOf } from '../ddl_statements';

// A word that writes, or runs something that may: with one of these the unit is not only a query
const NOT_ONLY_READING = ['INTO', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'EXEC', 'EXECUTE', 'CALL',
  'TRUNCATE', 'DROP', 'CREATE', 'ALTER'];
// a SELECT after one of these goes on with the query before it
const SET_OPERATORS = ['UNION', 'ALL', 'EXCEPT', 'INTERSECT', 'MINUS'];

// T-SQL needs no `;` between statements, so the SELECTs outside parentheses are counted
const isOneSelect = (sql, dialect) => {
  const tokens = tokensOf(sql, dialect);
  const words = tokens.filter(t => t.type === 'word').map(t => t.word);
  if (!['SELECT', 'WITH'].includes(words[0]) || words.some(w => NOT_ONLY_READING.includes(w))) {
    return false;
  }
  let depth = 0;
  let selects = 0;
  tokens.forEach((t, i) => {
    if (t.type === 'open') {
      depth += 1;
    } else if (t.type === 'close') {
      depth -= 1;
    } else if (depth === 0 && t.word === 'SELECT'
      && !SET_OPERATORS.includes((tokens[i - 1] || {}).word)) {
      selects += 1;
    }
  });
  return selects === 1;
};

// Line breaks in `text` between two offsets
export const lineBreaks = (text, from, to) => {
  let count = 0;
  for (let at = text.indexOf('\n', from); at >= 0 && at < to; at = text.indexOf('\n', at + 1)) {
    count += 1;
  }
  return count;
};

// source: {text, base, baseLine}. For a selection, `base` is the editor offset where it starts
// and `baseLine` the editor line of that offset, so spans and lines stay those of the editor.
// -> Unit[] in the order of the text; empty when there is nothing but blanks and comments
export const toUnits = ({ text, base = 0, baseLine = 1 }, dialect) => {
  const source = `${text || ''}`;
  const batches = dialect === 'mssql';
  let line = baseLine;
  let counted = 0;
  return (batches ? batchRanges(source) : splitRanges(source, dialect)).map((range, index) => {
    line += lineBreaks(source, counted, range.start);
    counted = range.start;
    const sql = source.slice(range.start, range.end);
    return {
      index,
      sql,
      span: { start: base + range.start, end: base + range.end },
      line,
      oneSelect: isOneSelect(sql, dialect),
    };
  });
};
