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

// Reading a unit may end at the row limit only when nothing can come after its one query: on
// SQL Server the batch is then cancelled, and a COMMIT after the SELECT would never run. T-SQL
// needs no `;` between statements, but every statement after the first starts with a keyword,
// so the unit must hold none of the words a statement starts with. A column that is named like
// one of them, unquoted, only makes the unit read to its end, which is the safe side.
export const STARTS_A_STATEMENT = ['ALTER', 'BACKUP', 'BEGIN', 'BREAK', 'BULK', 'CALL', 'CHECKPOINT',
  'CLOSE', 'COMMIT', 'CONTINUE', 'CONVERSATION', 'CREATE', 'DBCC', 'DEALLOCATE', 'DECLARE',
  'DELETE', 'DENY', 'DISABLE', 'DROP', 'DUMP', 'ENABLE', 'EXEC', 'EXECUTE', 'GOTO', 'GRANT', 'IF',
  'INSERT', 'INTO', 'KILL', 'LOAD', 'MERGE', 'OPEN', 'PRINT', 'RAISERROR', 'READTEXT', 'RECEIVE',
  'RECONFIGURE', 'RENAME', 'RESTORE', 'RETURN', 'REVERT', 'REVOKE', 'ROLLBACK', 'SAVE', 'SEND',
  'SET', 'SETUSER', 'SHUTDOWN', 'SIGNATURE', 'THROW', 'TRUNCATE', 'UPDATE', 'UPDATETEXT', 'USE',
  'WAITFOR', 'WHILE', 'WRITETEXT'];
// a SELECT after one of these goes on with the query before it
const SET_OPERATORS = ['UNION', 'ALL', 'EXCEPT', 'INTERSECT', 'MINUS'];

const isOneSelect = (sql, dialect) => {
  const tokens = tokensOf(sql, dialect);
  const words = tokens.filter(t => t.type === 'word').map(t => t.word);
  if (!['SELECT', 'WITH'].includes(words[0]) || words.some(w => STARTS_A_STATEMENT.includes(w))) {
    return false;
  }
  // FETCH belongs to a query only as OFFSET ... FETCH; otherwise it moves a cursor
  if (words.includes('FETCH') && !words.includes('OFFSET')) {
    return false;
  }
  let depth = 0;
  let selects = 0;
  let split = false;
  tokens.forEach((t, i) => {
    if (t.type === 'open') {
      depth += 1;
    } else if (t.type === 'close') {
      depth -= 1;
    } else if (t.type === 'semi' && words.length > 0 && i > 0 && i < tokens.length - 1) {
      split = true;
    } else if (depth === 0 && t.word === 'SELECT'
      && !SET_OPERATORS.includes((tokens[i - 1] || {}).word)) {
      selects += 1;
    }
  });
  return selects === 1 && !split;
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
