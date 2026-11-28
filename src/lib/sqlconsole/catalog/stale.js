// Did a finished run create, alter or drop objects? Pure. Read from the words of the units that
// ran, so a lone DROP that failed does not mark the tree stale.
//
// It errs towards "yes", because a refresh that was not needed costs a second behind the tree
// and one that was missed leaves the tree wrong:
//   - A statement counts when its first word is one of CHANGES, or when it is a SELECT with an
//     INTO before its FROM on the two databases where that makes a table.
//   - On SQL Server a batch holds statements with no `;` between them, so CREATE, ALTER and
//     DROP count anywhere outside parentheses there, and so do sp_rename (with EXEC or without)
//     and a SELECT ... INTO after other statements.
//   - A unit that succeeded counts for any such statement in it. A unit that failed or was
//     stopped counts too when it holds more than one statement: SQL Server goes on with a batch
//     after most errors, and a stop comes between statements, so what stands before the failure
//     may have run. A unit that is one statement, and failed, changed nothing.
// Dynamic SQL (EXEC('DROP ...'), a DO block) is not seen; Refresh covers it.

import { splitRanges, tokensOf } from '../../ddl_statements';

const CHANGES = ['CREATE', 'ALTER', 'DROP', 'RENAME', 'COMMENT'];
// words that begin a statement of their own in a T-SQL batch, whatever stands before them
const MSSQL_ANYWHERE = ['CREATE', 'ALTER', 'DROP'];
// the words a statement of a T-SQL batch begins with: two of them outside parentheses are two
// statements (or one that reads like two, which only costs a refresh)
const MSSQL_STARTS = [...MSSQL_ANYWHERE, 'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE',
  'TRUNCATE', 'EXEC', 'EXECUTE', 'DECLARE', 'SET', 'IF', 'WHILE', 'BEGIN', 'PRINT', 'USE', 'WITH',
  'GRANT', 'REVOKE', 'DENY', 'WAITFOR'];
// where SELECT ... INTO makes a table
const SELECT_INTO = ['mssql', 'postgresql'];

// words of a statement outside parentheses
const topWords = (tokens) => {
  let depth = 0;
  const words = [];
  tokens.forEach((t) => {
    if (t.type === 'open') {
      depth += 1;
    } else if (t.type === 'close') {
      depth -= 1;
    } else if (t.type === 'word' && depth === 0) {
      words.push(t.word);
    }
  });
  return words;
};

// a SELECT with an INTO before its FROM: `INSERT INTO t SELECT a FROM u` has none
const selectsInto = words => words.some((word, at) => {
  if (word !== 'SELECT') {
    return false;
  }
  const rest = words.slice(at + 1);
  const into = rest.indexOf('INTO');
  const from = rest.indexOf('FROM');
  return into >= 0 && (from < 0 || into < from);
});

const changesStatement = (words, dialect) => CHANGES.includes(words[0])
  || (SELECT_INTO.includes(dialect) && selectsInto(words))
  || (dialect === 'mssql'
    && (words.some(w => MSSQL_ANYWHERE.includes(w)) || words.includes('SP_RENAME')));

// more than one statement in what one unit sends
const isSeveral = (statements, dialect) => statements.length > 1 || (dialect === 'mssql'
  && statements.some(words => words.filter(w => MSSQL_STARTS.includes(w)).length > 1));

const succeeded = unit => !unit.cancelled && !unit.items.some(item => item.kind === 'error');

/**
 * @param {Object} outcome   a RunOutcome (sqlconsole/model.js)
 * @returns {boolean}
 */
export const changesCatalog = ({ plan, units }) => units.some((outcome) => {
  const unit = plan.units[outcome.index];
  if (!unit) {
    return false;
  }
  const statements = splitRanges(unit.sql, plan.dialect)
    .map(({ start, end }) => topWords(tokensOf(unit.sql.slice(start, end), plan.dialect)));
  return statements.some(words => changesStatement(words, plan.dialect))
    && (succeeded(outcome) || isSeveral(statements, plan.dialect));
});
