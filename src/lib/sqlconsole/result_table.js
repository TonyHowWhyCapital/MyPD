// Which statement and which table a result set came from. Pure.
//
// A unit of a run is one statement, except on SQL Server where it is a batch: two SELECTs with
// no `;` between them give two result sets in one unit. Nothing is guessed. When the unit is not
// a row of plain SELECTs that can be counted against its result sets, or the SELECT reads more
// than one table, the answer is null.

import { tokensOf } from '../ddl_statements';

const CONNECTS = ['UNION', 'ALL', 'EXCEPT', 'INTERSECT', 'MINUS'];
const SET_WORDS = ['UNION', 'EXCEPT', 'INTERSECT', 'MINUS'];
const STOPS = ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'FOR', 'OPTION',
  'WINDOW'];
const JOINS = ['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'NATURAL', 'APPLY'];
// words that follow a table name and are no alias
const NOT_ALIAS = [...STOPS, ...JOINS, ...SET_WORDS, 'INTO', 'ON', 'USING', 'WITH', 'FROM',
  'SELECT', 'TABLESAMPLE', 'PIVOT', 'UNPIVOT', 'PARTITION', 'AS'];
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
 * the answer is a segment only when every segment is a SELECT and their number is `count`.
 * @param {string} sql      the unit's text
 * @param {string} dialect  of ddl_statements
 * @param {number} at       0-based place of the result set among the unit's result sets
 * @param {number} count    how many result sets the unit gave
 * @returns {string|null}
 */
export const statementOfResult = (sql, dialect, at, count) => {
  const tokens = tokensOf(sql, dialect);
  if (tokens.some(token => token.open || token.type === 'sep')) {
    return null;
  }
  const segments = segmentsOf(tokens);
  if (segments.length !== count || at < 0 || at >= count
    || !segments.every(segment => isWord(segment[0], ['SELECT']))) {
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
  let i = from;
  for (;;) {
    const token = tokens[i];
    if (!token || !['word', 'quoted'].includes(token.type) || token.open) {
      return null;
    }
    parts.push(token.type === 'quoted' ? unquote(token.text) : token.text);
    i += 1;
    if (!(tokens[i] && tokens[i].type === 'other' && tokens[i].text === '.')) {
      break;
    }
    i += 1;
    if (tokens[i] && tokens[i].type === 'other' && tokens[i].text === '.') {
      parts.push('');
      i += 1;
    }
  }
  return parts.length <= 3 && parts.every((part, at) => part !== '' || at === 1)
    ? { parts, end: i } : null;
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

/**
 * The one table a plain SELECT reads, or null.
 * @param {string} sql      one statement
 * @param {string} dialect
 * @returns {{parts: string[], text: string} | null}
 *   parts: the parts of the name without their quotes, 1 to 3; `db..t` keeps '' in the middle
 *   text:  the name exactly as the statement writes it, quotes included
 */
export const tableOfQuery = (sql, dialect) => {
  const all = tokensOf(sql, dialect).map(token => ({ ...token, text: sql.slice(token.start, token.end) }));
  const last = all.length > 0 && all[all.length - 1].type === 'semi' ? all.length - 1 : all.length;
  const tokens = all.slice(0, last);
  if (all.slice(last + 1).length > 0 || tokens.some(token => token.open)
    || !isWord(tokens[0], ['SELECT'])) {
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
  if (end === null || (end < tokens.length && !isWord(tokens[end], STOPS))) {
    return null;
  }
  return { parts: name.parts, text: sql.slice(first.start, tokens[name.end - 1].end) };
};
