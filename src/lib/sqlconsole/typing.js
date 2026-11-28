// Where the cursor of a query tab stands, judged by the tab's dialect, and what to write there
// for a table name: the completion and the drop. Pure.
//
// The lexer is the one runs are split with (tokensOf in ddl_statements.js), so a comment, a
// string or a quoted name ends here exactly where it ends for Run. Nothing about the dialects'
// lexical rules is repeated in this file; only which quote opens a *name* is said here.

import { tokensOf, WORD_CHAR } from '../ddl_statements';
import { NAME_CLOSE } from '../testdata/sql_dialects';
import { plainName, writeName } from './names';

/** @typedef {'mssql'|'mysql'|'postgresql'|'oracle'|'sqlite'|'generic'} Dialect */
/** @typedef {'' | '"' | '[' | '`'} Opener */

/**
 * @typedef {Object} Typing
 * @property {'code' | 'comment' | 'string' | 'quoted'} where
 *   quoted: inside a quoted name the user opened and has not closed
 * @property {'table' | 'other'} position
 *   table: after FROM, JOIN, INTO, UPDATE, TABLE, REFERENCES, or after a comma of a FROM list
 * @property {string} typed       the name being typed: the word before the cursor, or in a
 *                                quoted name everything after the opener; without qualifier
 * @property {string[]} qualifier the parts before `.` typed in front of it, unquoted
 * @property {Opener} opener
 * @property {number} from        offset where a completion starts replacing: the opener when
 *                                quoted, else the first letter of `typed`
 * @property {number} closeAhead  characters after the cursor up to and with the quote that closes
 *                                this name: 1 when ace paired it, more inside a name that is
 *                                closed already, 0 when nothing closes it
 */

// Quotes that open a name, per dialect. Every other quote the lexer reports opens a string.
// `[` is listed only where the lexer reads it as a quote at all (not mysql, postgresql,
// oracle); a test walks every dialect so the two can never disagree.
export const NAME_QUOTES = {
  mssql: ['"', '['],
  mysql: ['`'],
  postgresql: ['"'],
  oracle: ['"'],
  sqlite: ['"', '[', '`'],
  generic: ['"', '[', '`'],
};
const TABLE_WORDS = ['FROM', 'JOIN', 'INTO', 'UPDATE', 'TABLE', 'REFERENCES'];
// Walking back from a comma, the first of these at the same depth says whose list it is. JOIN,
// ON and USING are left out: a comma after `join b on a.x = b.x` starts one more table.
const CLAUSE_WORDS = ['SELECT', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'SET', 'VALUES',
  'INTO', 'UPDATE', 'LIMIT', 'UNION', 'EXCEPT', 'INTERSECT', 'WITH', 'RETURNING', 'BY'];
const MAX_QUALIFIER = 2;

// the lexer reads an unknown dialect as generic
const quotesOf = dialect => NAME_QUOTES[dialect] || NAME_QUOTES.generic;

const isDot = (before, token) => token.type === 'other' && before[token.start] === '.';

/**
 * table when the token before `at` is one of TABLE_WORDS, or is a comma whose list belongs to
 * FROM: walking back at paren depth 0 (a `)` skips to its `(`, an unmatched `(` ends the walk)
 * the first of CLAUSE_WORDS is FROM. A `;` or a GO line ends the walk too.
 */
const positionBefore = (before, tokens, at) => {
  const prev = tokens[at - 1];
  if (!prev) {
    return 'other';
  }
  if (prev.type === 'word') {
    return TABLE_WORDS.includes(prev.word) ? 'table' : 'other';
  }
  if (prev.type !== 'other' || before[prev.start] !== ',') {
    return 'other';
  }
  let depth = 0;
  for (let i = at - 2; i >= 0; i -= 1) {
    const t = tokens[i];
    if (t.type === 'semi' || t.type === 'sep') {
      return 'other';
    }
    if (t.type === 'close') {
      depth += 1;
    } else if (t.type === 'open') {
      if (depth === 0) {
        return 'other';
      }
      depth -= 1;
    } else if (depth === 0 && t.type === 'word' && CLAUSE_WORDS.includes(t.word)) {
      return t.word === 'FROM' ? 'table' : 'other';
    }
  }
  return 'other';
};

// The text of a part typed before a dot: a word, or a closed quoted name without its quotes
const partText = (before, token, dialect) => {
  if (token.type === 'word') {
    return before.slice(token.start, token.end);
  }
  const opener = before[token.start];
  if (token.type !== 'quoted' || token.open || !quotesOf(dialect).includes(opener)) {
    return null;
  }
  const close = NAME_CLOSE[opener];
  return before.slice(token.start + 1, token.end - 1).split(close + close).join(close);
};

// How far the quote that closes the name under the cursor is, 0 when the name is not closed.
// `[` closes at the next `]` unless another `[` comes first. A quote that opens and closes with
// one character closes at the next one when an odd number of them is left on the line: an even
// number pair up among themselves, and the name under the cursor is still open.
const closeAheadOf = (after, opener) => {
  const close = NAME_CLOSE[opener];
  const at = after.indexOf(close);
  if (at < 0) {
    return 0;
  }
  if (opener === '[') {
    return after.slice(0, at).includes('[') ? 0 : at + 1;
  }
  return after.split(close).length % 2 === 0 ? at + 1 : 0;
};

/**
 * @param {string} before      the editor text from its start to the cursor
 * @param {string} after       the rest of the cursor's line ('' at its end)
 * @param {Dialect} dialect
 * @returns {Typing}
 *
 * Cost: one lexer pass over `before` and a walk back over the tokens of the current statement.
 */
export const typingAt = (before, after, dialect) => {
  const all = tokensOf(before, dialect, { comments: true });
  const n = before.length;
  const last = all[all.length - 1];
  const result = {
    where: 'code', position: 'other', typed: '', qualifier: [], opener: '', from: n, closeAhead: 0,
  };
  if (last && last.open && last.type === 'comment') {
    return { ...result, where: 'comment' };
  }
  // a comment between FROM and the name does not change where the name stands
  const tokens = all.filter(token => token.type !== 'comment');
  let at = tokens.length;
  if (last && last.open) {
    const quote = before[last.start];
    const text = before.slice(last.start + 1);
    // a quoted name never holds a line break: an open quote of an earlier line is a string
    if (last.type !== 'quoted' || !quotesOf(dialect).includes(quote) || text.includes('\n')) {
      return { ...result, where: 'string' };
    }
    Object.assign(result, {
      where: 'quoted', typed: text, opener: quote, from: last.start, closeAhead: closeAheadOf(after, quote),
    });
    at -= 1;
  } else if (last && last.type === 'word' && last.end === n) {
    Object.assign(result, { typed: before.slice(last.start, n), from: last.start });
    at -= 1;
  }
  let edge = result.from;
  while (result.qualifier.length < MAX_QUALIFIER && at >= 2) {
    const dot = tokens[at - 1];
    const part = tokens[at - 2];
    const text = isDot(before, dot) && dot.end === edge && part.end === dot.start
      ? partText(before, part, dialect) : null;
    if (text === null) {
      break;
    }
    result.qualifier.unshift(text);
    edge = part.start;
    at -= 2;
  }
  result.position = positionBefore(before, tokens, at);
  return result;
};

/**
 * @typedef {Object} Edit
 * @property {number} from    offsets into the editor text
 * @property {number} to
 * @property {string} text
 * @property {number} caret   offset of the caret after the edit
 */

/**
 * What choosing `ref` in the popup does. Replaces what was typed of the name (and the opener,
 * and the rest of a quoted name up to the quote that closes it) with the name as a person
 * writes it (writeName):
 *   - no opener: bare when legal, else quoted. A model name is folded the way the dialect folds
 *     (writtenName), a name read from the database is written as stored (catalogName)
 *   - opener typed: every part quoted in the opener's style, so `"Ord` gives one pair of quotes
 *     (`"orders"` for a model name on PostgreSQL), never two
 *   - a qualifier typed (`dbo.Ord`): only the parts after it are written; the qualifier stays
 * @param {Typing} typing
 * @param {number} cursor     offset of the cursor
 * @param {import('./names').NameRef | string} ref   an entry of the name list; a string is the
 *                            physical name of a model entry
 * @param {Dialect} dialect
 * @returns {Edit}
 */
export const completionEdit = (typing, cursor, ref, dialect) => {
  const text = writeName(ref, dialect, { opener: typing.opener, skip: typing.qualifier.length });
  return {
    from: typing.from,
    to: cursor + typing.closeAhead,
    text,
    caret: typing.from + text.length,
  };
};

// a name written in code would run into the closing quote before it or the opening one after it
const CLOSING = /[)\]"'`]/;
const OPENING = /[(\["'`]/;

/**
 * What dropping names from a tree does at `at`: the names written for the dialect, comma
 * separated in the order given, with a blank added on a side where the neighbour would glue to
 * them. The caret goes after the last name, before an added trailing blank. Inside a comment, a
 * string or a quoted name the names are written as plain text (plainName). Also what "insert
 * name" at the cursor of the database tree uses: the cursor is a drop point.
 * @param {Array<import('./names').NameRef | string>} refs   a string is a model name
 * @param {number} at
 * @param {string} prev   the character before `at` ('' at a line start)
 * @param {string} next   the character after `at`
 * @param {Dialect} dialect
 * @param {Typing['where']} [where]
 * @returns {Edit}
 */
export const dropEdit = (refs, at, prev, next, dialect, where = 'code') => {
  const written = refs.map(ref => (where === 'code' ? writeName(ref, dialect) : plainName(ref)))
    .join(', ');
  // a quote next to the drop is a delimiter of the text only in code
  const code = where === 'code';
  const lead = prev && (WORD_CHAR.test(prev) || (code && CLOSING.test(prev))) ? ' ' : '';
  const trail = next && (WORD_CHAR.test(next) || (code && OPENING.test(next))) ? ' ' : '';
  return {
    from: at, to: at, text: `${lead}${written}${trail}`, caret: at + lead.length + written.length,
  };
};

/**
 * A statement of several lines at the cursor: on a line of its own. A line break goes before it
 * when the line before the cursor holds anything but blanks, and one after it when the rest of
 * the line does. The caret ends after the statement, before a break added behind it. A selection
 * is replaced.
 * @param {number} from        selection start (offset into the editor text)
 * @param {number} to          selection end
 * @param {string} lineBefore  the text of the line before `from`
 * @param {string} lineAfter   the text of the line after `to`
 * @param {string} text
 * @returns {Edit}
 */
export const blockEdit = (from, to, lineBefore, lineAfter, text) => {
  const lead = lineBefore.trim() ? '\n' : '';
  const trail = lineAfter.trim() ? '\n' : '';
  return {
    from, to, text: `${lead}${text}${trail}`, caret: from + lead.length + text.length,
  };
};
