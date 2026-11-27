// Editor text -> the units a run sends to the database, each in one Statement.execute. Pure.
//
// SQL Server takes a batch, the text between GO lines: control flow, variables and several
// result sets stay together, as in its own tools. Every other database takes one statement.
// MySQL's DELIMITER lines and `GO 5` repeat counts are not read: they reach the database and
// fail with its own message.
//
// Unit = {index, sql, span: {start, end}, line, serverCap}
//   span       offsets into the editor text; sql === editorText.slice(span.start, span.end), so
//              a place the database reports inside the unit is an editor place by addition
//   line       the editor line of span.start, counted from 1
//   serverCap  whether the database itself may stop at the row limit (see mypd.SqlRun)

import { batchRanges, splitRanges, tokensOf } from '../ddl_statements';

// mssql-jdbc limits rows with SET ROWCOUNT, which also limits the rows an UPDATE or a DELETE
// touches. Only a batch that starts with SELECT and holds none of these words may be limited
// by the server; any other batch is read to the limit and then closed.
const NOT_ONLY_READING = ['INTO', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'EXEC', 'EXECUTE',
  'TRUNCATE', 'DROP', 'CREATE', 'ALTER'];

const onlyReads = (batch) => {
  const words = tokensOf(batch, 'mssql').filter(t => t.type === 'word').map(t => t.word);
  return words[0] === 'SELECT' && !words.some(w => NOT_ONLY_READING.includes(w));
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
  const source = text === undefined || text === null ? '' : `${text}`;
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
      serverCap: !batches || onlyReads(sql),
    };
  });
};
