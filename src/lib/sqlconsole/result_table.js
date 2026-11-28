// Which statement and which table a result set came from, and which of its columns are plain
// columns of that table. Pure.
//
// A unit of a run is one statement, except on SQL Server where it is a batch: two SELECTs with
// no `;` between them give two result sets in one unit. Nothing is guessed. When the unit is not
// a row of pure SELECTs that can be counted against its result sets, or the SELECT reads more
// than one table, the answer is null. A segment that gives no result set (SELECT ... INTO, an
// assignment to a variable) or one that may give more (EXEC, OUTPUT) would shift every result
// set after it onto the wrong statement.

import { tokensOf } from '../ddl_statements';
import { STARTS_A_STATEMENT } from './units';

const CONNECTS = ['UNION', 'ALL', 'EXCEPT', 'INTERSECT', 'MINUS'];
const SET_WORDS = ['UNION', 'EXCEPT', 'INTERSECT', 'MINUS'];
const STOPS = ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'OPTION', 'WINDOW'];
// what FOR starts at the end of a SELECT that still reads one table; FOR JSON and FOR XML do not
const LOCKS = ['UPDATE', 'SHARE', 'NO', 'KEY', 'READ', 'BROWSE'];
const JOINS = ['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'NATURAL', 'APPLY'];
// words that follow a table name and are no alias
const NOT_ALIAS = [...STOPS, 'FOR', ...JOINS, ...SET_WORDS, 'INTO', 'ON', 'USING', 'WITH', 'FROM',
  'SELECT', 'TABLESAMPLE', 'PIVOT', 'UNPIVOT', 'PARTITION', 'AS'];
// On SQL Server the words that start another statement in the batch. END closes a CASE, FETCH
// follows OFFSET, and ELSE, UPDATE and WITH are read with what is around them.
const STARTS = [...STARTS_A_STATEMENT, 'ELSE', 'OUTPUT', 'WITH'];
// a bare word in a select list that is a value and no column
const VALUES = ['NULL', 'TRUE', 'FALSE', 'DEFAULT', 'CURRENT_TIMESTAMP', 'CURRENT_DATE',
  'CURRENT_TIME', 'CURRENT_USER', 'SESSION_USER', 'SYSTEM_USER', 'USER', 'LOCALTIME',
  'LOCALTIMESTAMP'];
// a word after FROM that is a modifier, not a table
const NOT_TABLE = ['ONLY', 'LATERAL', 'SELECT', 'WHERE', ...JOINS];
// the table hints SQL Server accepts without WITH, inside brackets
const BARE_HINTS = /^(?:NOLOCK|HOLDLOCK|READPAST|READUNCOMMITTED|READCOMMITTED|REPEATABLEREAD|SERIALIZABLE|UPDLOCK|XLOCK|ROWLOCK|PAGLOCK|TABLOCK|TABLOCKX|NOWAIT|NOEXPAND|FASTFIRSTROW)$/;

const isWord = (token, words) => !!token && token.type === 'word'
  && (words ? words.includes(token.word) : true);

// the tokens and the depth of the bracket each one stands in (an opening bracket stands outside)
const withDepth = (tokens) => {
  let depth = 0;
  return tokens.map((token) => {
    if (token.type === 'close') {
      depth = Math.max(0, depth - 1);
    }
    const at = depth;
    if (token.type === 'open') {
      depth += 1;
    }
    return { token, depth: at };
  });
};

// the tokens of `sql` with the text of each
const textTokens = (sql, dialect) => tokensOf(sql, dialect)
  .map(token => ({ ...token, text: sql.slice(token.start, token.end) }));

const isText = (token, text) => !!token && token.type === 'other' && token.text === text;

// `@x =` or `@@x =` at tokens[i]
const assignsAt = (tokens, i) => {
  let j = i;
  while (isText(tokens[j], '@')) {
    j += 1;
  }
  return j > i && !isText(tokens[i - 1], '@') && isWord(tokens[j]) && isText(tokens[j + 1], '=');
};

// a segment that gives exactly the one result set of its SELECT
const isPure = (segment, dialect) => {
  let listed = true;
  let cases = 0;
  return withDepth(segment).every(({ token, depth }, i) => {
    if (depth > 0) {
      return true;
    }
    listed = listed && !isWord(token, ['FROM']);
    if (isWord(token, ['INTO']) || (listed && assignsAt(segment, i))) {
      return false;
    }
    if (dialect !== 'mssql' || token.type !== 'word') {
      return true;
    }
    const next = segment[i + 1];
    if (token.word === 'CASE' || token.word === 'END') {
      cases = Math.max(0, cases + (token.word === 'CASE' ? 1 : -1));
      return true;
    }
    return (token.word === 'ELSE' && cases > 0)
      || (token.word === 'UPDATE' && isWord(segment[i - 1], ['FOR']))
      || (token.word === 'WITH' && !!next && (next.type === 'open' || isWord(next, ['TIES'])))
      || !STARTS.includes(token.word);
  });
};

const segmentsOf = (tokens) => {
  const segments = [[]];
  withDepth(tokens).forEach(({ token, depth }, i) => {
    const before = tokens[i - 1];
    if (depth === 0 && token.type === 'semi') {
      segments.push([]);
      return;
    }
    const continues = before && (isWord(before, CONNECTS) || before.type === 'open');
    if (depth === 0 && isWord(token, ['SELECT']) && segments[segments.length - 1].length > 0
      && !continues) {
      segments.push([]);
    }
    segments[segments.length - 1].push(token);
  });
  return segments.filter(segment => segment.length > 0);
};

/**
 * The statement that gave the `at`-th result set of a unit, or null when that cannot be told.
 * Segments are cut at every `;` and before every SELECT that does not continue a set operation;
 * the answer is a segment only when every segment is a pure SELECT and their number is `count`.
 * A segment is not pure when it holds, at bracket depth 0, INTO, an assignment `@x =` before its
 * FROM, or (SQL Server only, where a unit is a batch) a word that starts another statement.
 * @param {string} sql      the unit's text
 * @param {string} dialect  of ddl_statements
 * @param {number} at       0-based place of the result set among the unit's result sets
 * @param {number} count    how many result sets the unit gave
 * @returns {string|null}
 */
export const statementOfResult = (sql, dialect, at, count) => {
  const tokens = textTokens(sql, dialect);
  if (tokens.some(token => token.open || token.type === 'sep')) {
    return null;
  }
  const segments = segmentsOf(tokens);
  if (segments.length !== count || at < 0 || at >= count
    || !segments.every(segment => isWord(segment[0], ['SELECT']) && isPure(segment, dialect))) {
    return null;
  }
  const segment = segments[at];
  return sql.slice(segment[0].start, segment[segment.length - 1].end);
};

const unquote = (text) => {
  const close = { '[': ']', '"': '"', '`': '`' }[text[0]];
  const inner = text.slice(1, -1);
  return inner.split(close + close).join(close);
};

// the name starting at tokens[from]: {parts, end} with end the index after it, or null
const nameAt = (tokens, from) => {
  const parts = [];
  const quoted = [];
  let i = from;
  for (;;) {
    const token = tokens[i];
    if (!token || !['word', 'quoted'].includes(token.type) || token.open) {
      return null;
    }
    parts.push(token.type === 'quoted' ? unquote(token.text) : token.text);
    quoted.push(token.type === 'quoted');
    i += 1;
    if (!isText(tokens[i], '.')) {
      break;
    }
    i += 1;
    if (isText(tokens[i], '.')) {
      parts.push('');
      quoted.push(false);
      i += 1;
    }
  }
  return parts.length <= 3 && parts.every((part, at) => part !== '' || at === 1)
    ? { parts, quoted, end: i } : null;
};

// a hint in brackets from tokens[from], whose first token is `(`: the index after it, or null
const hintEnd = (tokens, from, bare) => {
  let i = from + 1;
  for (; i < tokens.length && tokens[i].type !== 'close'; i += 1) {
    const token = tokens[i];
    const ok = (token.type === 'word' && (!bare || BARE_HINTS.test(token.word)))
      || (token.type === 'other' && token.text === ',');
    if (!ok) {
      return null;
    }
  }
  return i < tokens.length ? i + 1 : null;
};

// the index after the alias and the hint that may follow the table name, or null
const tailEnd = (tokens, from, dialect) => {
  let i = from;
  if (isWord(tokens[i], ['AS'])) {
    i += 1;
    const alias = tokens[i];
    if (!alias || !['word', 'quoted'].includes(alias.type) || alias.open
      || (alias.type === 'word' && NOT_ALIAS.includes(alias.word))) {
      return null;
    }
    i += 1;
  } else if (tokens[i] && (tokens[i].type === 'quoted'
    || (tokens[i].type === 'word' && !NOT_ALIAS.includes(tokens[i].word)))) {
    i += 1;
  }
  if (dialect === 'mssql' && isWord(tokens[i], ['WITH']) && tokens[i + 1]
    && tokens[i + 1].type === 'open') {
    return hintEnd(tokens, i + 1, false);
  }
  if (dialect === 'mssql' && tokens[i] && tokens[i].type === 'open') {
    return hintEnd(tokens, i, true);
  }
  return i;
};

// the index after DISTINCT, ALL and TOP n, TOP (n), PERCENT, WITH TIES that open a select list
const listStart = (tokens) => {
  let i = 1;
  while (isWord(tokens[i], ['DISTINCT', 'ALL'])) {
    i += 1;
  }
  if (isWord(tokens[i], ['TOP'])) {
    i += 1;
    if (tokens[i] && tokens[i].type === 'open') {
      while (tokens[i] && tokens[i].type !== 'close') {
        i += 1;
      }
    }
    i += 1;
    i += isWord(tokens[i], ['PERCENT']) ? 1 : 0;
    i += isWord(tokens[i], ['WITH']) && isWord(tokens[i + 1], ['TIES']) ? 2 : 0;
  }
  return i;
};

const nameText = token => (token.type === 'quoted' ? unquote(token.text) : token.text);
// MySQL reads "x" as a string
const isName = (token, dialect) => !!token && !token.open && (token.type === 'word'
  || (token.type === 'quoted' && !(dialect === 'mysql' && token.text[0] === '"')));

/**
 * @typedef {{star: true} | {column: string} | null} SelectItem
 *   star:   `*` or `x.*`
 *   column: a bare reference to a column, `name`, `t.name`, `[name]`: its name without quotes.
 *           An alias makes it null unless the alias is that same name without regard to case.
 *   null:   anything else (an expression, a function, a literal, an alias that renames)
 */
const itemOf = (tokens, dialect) => {
  if (tokens.length === 1 && isText(tokens[0], '*')) {
    return { star: true };
  }
  const last = [];
  let i = 0;
  for (;;) {
    if (!isName(tokens[i], dialect)) {
      return null;
    }
    last.push(tokens[i]);
    i += 1;
    if (!isText(tokens[i], '.')) {
      break;
    }
    i += 1;
    if (isText(tokens[i], '*') && i === tokens.length - 1 && last.length <= 3) {
      return { star: true };
    }
  }
  const column = last[last.length - 1];
  if (last.length > 4 || /^[0-9]/.test(column.text)
    || (last.length === 1 && column.type === 'word' && VALUES.includes(column.word))) {
    return null;
  }
  const name = nameText(column);
  const rest = isWord(tokens[i], ['AS']) ? tokens.slice(i + 1) : tokens.slice(i);
  if (rest.length === 0 && i === tokens.length) {
    return { column: name };
  }
  const alias = rest.length === 1 && isName(rest[0], dialect)
    && !(rest[0].type === 'word' && NOT_ALIAS.includes(rest[0].word)) ? nameText(rest[0]) : null;
  return alias !== null && alias.toLowerCase() === name.toLowerCase() ? { column: name } : null;
};

// the select list of tokens[0..from), cut at the commas of depth 0
const itemsOf = (deep, from, dialect) => {
  const items = [[]];
  deep.slice(listStart(deep.map(d => d.token)), from).forEach(({ token, depth }) => {
    if (depth === 0 && isText(token, ',')) {
      items.push([]);
    } else {
      items[items.length - 1].push(token);
    }
  });
  return items.map(tokens => itemOf(tokens, dialect));
};

/**
 * Which columns of a result are plain columns of the table, from the select list. With one star,
 * the items before it stand for the first columns and the items after it for the last ones.
 * @param {SelectItem[]} items
 * @param {ReadonlyArray<{name: string}>} columns   the result's columns
 * @returns {boolean[]}  one per result column
 */
export const plainColumns = (items, columns) => {
  const stars = items.filter(item => item && item.star).length;
  const none = columns.map(() => false);
  if (stars > 1 || (stars === 0 && items.length !== columns.length)
    || (stars === 1 && items.length - 1 > columns.length)) {
    return none;
  }
  const at = items.findIndex(item => item && item.star);
  const after = at < 0 ? 0 : items.length - at - 1;
  return columns.map((column, c) => {
    let item = items[c];
    if (at >= 0 && c >= at) {
      item = c >= columns.length - after ? items[items.length - (columns.length - c)] : items[at];
    }
    return !!item && (item.star === true
      || (typeof item.column === 'string' && item.column.toLowerCase() === column.name.toLowerCase()));
  });
};

/**
 * The one table a plain SELECT reads, or null.
 * @param {string} sql      one statement
 * @param {string} dialect
 * @returns {{parts: string[], quoted: boolean[], text: string, items: SelectItem[]} | null}
 *   parts:  the parts of the name without their quotes, 1 to 3; `db..t` keeps '' in the middle
 *   quoted: for each part, whether the statement wrote it in quotes
 *   text:   the name exactly as the statement writes it, quotes included
 *   items:  the select list in order
 */
export const tableOfQuery = (sql, dialect) => {
  const all = textTokens(sql, dialect);
  const last = all.length > 0 && all[all.length - 1].type === 'semi' ? all.length - 1 : all.length;
  const tokens = all.slice(0, last);
  if (tokens.some(token => token.open) || !isWord(tokens[0], ['SELECT'])) {
    return null;
  }
  const deep = withDepth(tokens);
  if (deep.some(({ token, depth }) => depth === 0 && token.type === 'word'
    && (SET_WORDS.includes(token.word) || token.word === 'INTO'))
    || deep.some(({ token, depth }) => depth === 0 && token.type === 'semi')) {
    return null;
  }
  const from = deep.findIndex(({ token, depth }) => depth === 0 && isWord(token, ['FROM']));
  if (from < 0) {
    return null;
  }
  const first = tokens[from + 1];
  if (!first || (first.type === 'word' && NOT_TABLE.includes(first.word))) {
    return null;
  }
  const name = nameAt(tokens, from + 1);
  if (!name) {
    return null;
  }
  const end = tailEnd(tokens, name.end, dialect);
  const locks = isWord(tokens[end], ['FOR']) && isWord(tokens[end + 1], LOCKS);
  if (end === null || (end < tokens.length && !isWord(tokens[end], STOPS) && !locks)) {
    return null;
  }
  return {
    parts: name.parts,
    quoted: name.quoted,
    text: sql.slice(first.start, tokens[name.end - 1].end),
    items: itemsOf(deep, from, dialect),
  };
};
