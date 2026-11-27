// What a run asks about before it starts: DROP, TRUNCATE, and a DELETE or UPDATE with no WHERE
// of its own. Pure.
//
// A guard against a slip, not a security boundary. It reads the words of the text, so SQL that
// is built in a string and executed is not seen. It errs towards asking: a WHERE inside a
// subquery does not count, nor does one that belongs to the statement after.
//
// Danger = {unit, reason, span, line, preview}
//   unit     index of the unit the statement is in
//   reason   'drop' | 'truncate' | 'deleteAll' | 'updateAll'
//   span     editor span of the statement; line: its editor line, counted from 1
//   preview  the statement on one line without its comments, at most 160 characters

import { tokensOf } from '../ddl_statements';
import { lineBreaks } from './units';

const PREVIEW_LENGTH = 160;

// T-SQL needs no `;` between statements: outside parentheses these words begin the next one
const STARTS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'CREATE', 'ALTER', 'DROP',
  'TRUNCATE', 'EXEC', 'EXECUTE', 'PRINT', 'IF', 'ELSE', 'WHILE', 'BEGIN', 'END', 'DECLARE',
  'RETURN', 'COMMIT', 'ROLLBACK', 'GRANT', 'REVOKE', 'CALL'];
// DELETE or UPDATE after one of these is a part of another statement: FOR UPDATE, AFTER
// DELETE, BEFORE INSERT OR UPDATE, INSTEAD OF DELETE, GRANT UPDATE
const CLAUSE_AFTER = ['FOR', 'AFTER', 'BEFORE', 'OR', 'OF', 'GRANT', 'REVOKE', 'DENY'];
// ON DELETE CASCADE, ON UPDATE SET NULL, MySQL's ON UPDATE CURRENT_TIMESTAMP. ON alone does
// not tell: T-SQL's `SET NOCOUNT ON` with a DELETE on the next line is two statements.
const CLAUSE_AFTER_ON = ['CASCADE', 'SET', 'NO', 'RESTRICT', 'TO', 'CURRENT_TIMESTAMP', 'NOW',
  'LOCALTIME', 'LOCALTIMESTAMP'];
// INSERT ... ON CONFLICT ... DO UPDATE; elsewhere DO starts the body of a loop
const UPSERT_WITH_DO = ['postgresql', 'sqlite'];

const at = (tokens, i) => tokens[i] || {};

// DELETE or UPDATE at tokens[i] is a part of another statement, or loses nothing
const isClause = (sql, tokens, i, dialect) => {
  const prev = at(tokens, i - 1);
  const next = at(tokens, i + 1);
  return next.word === 'STATISTICS'
    || (prev.type === 'other' && sql[prev.start] === ',')
    || CLAUSE_AFTER.includes(prev.word)
    || (prev.word === 'ON' && CLAUSE_AFTER_ON.includes(next.word))
    || (prev.word === 'KEY' && ['DUPLICATE', 'NO'].includes(at(tokens, i - 2).word))
    || (prev.word === 'DO' && UPSERT_WITH_DO.includes(dialect))
    // T-SQL: IF UPDATE(column) inside a trigger
    || (next.type === 'open' && ['IF', 'AND', 'NOT'].includes(prev.word));
};

// A word of STARTS that goes on with the statement it stands in
const CONTINUES = {
  DELETE: isClause,
  UPDATE: isClause,
  DROP: (sql, tokens, i, dialect, statement) => statement.first === 'ALTER',
  TRUNCATE: (sql, tokens, i, dialect, statement) => statement.first === 'ALTER',
  // FROM a INNER MERGE JOIN b
  MERGE: (sql, tokens, i) => at(tokens, i + 1).word === 'JOIN',
  IF: (sql, tokens, i, dialect) => {
    // DROP TABLE IF EXISTS t, CREATE TABLE IF NOT EXISTS t; IF EXISTS (SELECT ...) is a test
    const exists = at(tokens, i + 1).word === 'NOT' ? i + 2 : i + 1;
    return (at(tokens, exists).word === 'EXISTS' && at(tokens, exists + 1).type !== 'open')
      // MySQL's IF(a, b, c)
      || (dialect === 'mysql' && at(tokens, i + 1).type === 'open');
  },
};

// The statements of a unit as ranges of tokens, {from, to, first, merge}, and the parenthesis
// depth each token stands at. A MERGE runs to its `;`: its WHEN MATCHED THEN UPDATE and
// THEN DELETE are parts of it.
const statementsOf = (sql, tokens, dialect) => {
  const statements = [];
  const depths = [];
  let current = null;
  let depth = 0;
  let cases = 0;
  tokens.forEach((t, i) => {
    depths.push(depth);
    if (t.type === 'semi' || t.type === 'sep') {
      current = null;
      depth = 0;
      cases = 0;
      return;
    }
    const starts = !current || (depth === 0 && cases === 0 && STARTS.includes(t.word)
      && !current.merge
      && !(CONTINUES[t.word] && CONTINUES[t.word](sql, tokens, i, dialect, current)));
    if (starts) {
      current = {
        from: i,
        to: i + 1,
        first: t.word,
        merge: t.word === 'MERGE' && at(tokens, i + 1).word !== 'JOIN',
      };
      statements.push(current);
    } else {
      current.to = i + 1;
    }
    if (t.type === 'open') {
      depth += 1;
    } else if (t.type === 'close') {
      depth = Math.max(0, depth - 1);
    } else if (t.word === 'CASE') {
      cases += 1;
    } else if (t.word === 'END' && cases > 0) {
      cases -= 1;
    }
  });
  return { statements, depths };
};

// A WHERE after tokens[i] in the same statement and inside the same parentheses
const hasOwnWhere = (tokens, depths, i, to) => {
  for (let j = i + 1; j < to && depths[j] >= depths[i]; j += 1) {
    if (tokens[j].word === 'WHERE' && depths[j] === depths[i]) {
      return true;
    }
  }
  return false;
};

const reasonsOf = (sql, tokens, depths, statement, dialect) => {
  const reasons = [];
  for (let i = statement.from; i < statement.to; i += 1) {
    const { word } = tokens[i];
    let reason = { DROP: 'drop', TRUNCATE: 'truncate' }[word];
    if ((word === 'DELETE' || word === 'UPDATE') && !statement.merge
      && !isClause(sql, tokens, i, dialect) && !hasOwnWhere(tokens, depths, i, statement.to)) {
      reason = word === 'DELETE' ? 'deleteAll' : 'updateAll';
    }
    // WHEN NOT MATCHED BY SOURCE THEN DELETE empties a table when the source is empty
    if (word === 'DELETE' && statement.merge && at(tokens, i - 1).word === 'THEN') {
      reason = 'deleteAll';
    }
    if (reason && !reasons.includes(reason)) {
      reasons.push(reason);
    }
  }
  return reasons;
};

const previewOf = (sql, tokens) => {
  const text = tokens.map((t, i) => {
    const apart = i > 0 && t.start > tokens[i - 1].end;
    return `${apart ? ' ' : ''}${sql.slice(t.start, t.end)}`;
  }).join('').replace(/\s+/g, ' ');
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH - 1)}…` : text;
};

// units: of toUnits. -> Danger[] in the order of the text; empty: the run starts without asking
export const dangers = (units, dialect) => {
  const found = [];
  units.forEach((unit) => {
    const tokens = tokensOf(unit.sql, dialect);
    const { statements, depths } = statementsOf(unit.sql, tokens, dialect);
    statements.forEach((statement) => {
      const reasons = reasonsOf(unit.sql, tokens, depths, statement, dialect);
      if (reasons.length === 0) {
        return;
      }
      const { start } = tokens[statement.from];
      const { end } = tokens[statement.to - 1];
      const place = {
        unit: unit.index,
        span: { start: unit.span.start + start, end: unit.span.start + end },
        line: unit.line + lineBreaks(unit.sql, 0, start),
        preview: previewOf(unit.sql, tokens.slice(statement.from, statement.to)),
      };
      reasons.forEach(reason => found.push({ ...place, reason }));
    });
  });
  return found;
};
