// Did a finished run create, alter or drop objects? Pure. Read from the words of the units that
// ran without an error, so a DROP that failed does not mark the tree stale.
//
// It errs towards "yes": a successful unit with one of CHANGES as the first word of one of its
// statements counts. On SQL Server a batch holds statements with no `;` between them, so CREATE,
// ALTER and DROP count anywhere outside parentheses there, and so do `EXEC sp_rename` and a
// `SELECT ... INTO`, which makes a table. Dynamic SQL (EXEC('DROP ...')) is not seen; Refresh
// covers it.

import { splitRanges, tokensOf } from '../../ddl_statements';

const CHANGES = ['CREATE', 'ALTER', 'DROP', 'RENAME', 'COMMENT'];
// words that begin a statement of their own in a T-SQL batch, whatever stands before them
const MSSQL_ANYWHERE = ['CREATE', 'ALTER', 'DROP'];
const EXEC = ['EXEC', 'EXECUTE'];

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

const changesStatement = (sql, dialect) => {
  const words = topWords(tokensOf(sql, dialect));
  if (CHANGES.includes(words[0])) {
    return true;
  }
  if (dialect !== 'mssql') {
    return false;
  }
  return words.some(w => MSSQL_ANYWHERE.includes(w))
    || (EXEC.includes(words[0]) && words[1] === 'SP_RENAME')
    || (words[0] === 'SELECT' && words.includes('INTO'));
};

const succeeded = unit => !unit.cancelled && !unit.items.some(item => item.kind === 'error');

/**
 * @param {Object} outcome   a RunOutcome (sqlconsole/model.js)
 * @returns {boolean}
 */
export const changesCatalog = ({ plan, units }) => units.some((outcome) => {
  const unit = plan.units[outcome.index];
  return !!unit && succeeded(outcome) && splitRanges(unit.sql, plan.dialect)
    .some(({ start, end }) => changesStatement(unit.sql.slice(start, end), plan.dialect));
});
