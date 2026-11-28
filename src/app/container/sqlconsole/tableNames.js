// Table names in one query editor: the rows of ace's popup, and drops from the model tree. Like
// editor.js, this is ace glue only; the rest of the tab calls attachTableNames and never an ace
// method. The decisions (which names, in which order, written how) are in
// lib/sqlconsole/names.js, typing.js and table_drag.js.
//
// ace 1.43.2 asks the completers once when its popup opens and afterwards only filters that
// list (ext-language_tools.js:1871-1885). Our rows are ranked by us and ace's filter leaves them
// as they are, so the list is asked for again after every keystroke that changes the word while
// the popup is open: popupMove says when.
//
// State and its owner, all in the closure of attachTableNames: `shown`, the captions of our rows
// in the last gather, `alone`, whether those rows are all the popup lists, and, in acceptDrops,
// the drop caret and how many elements of the editor a table drag has entered. Nothing else is
// kept; the model, the dialect and the labels are read through `read` whenever they are needed.

import { WORD_CHAR } from '../../../lib/ddl_statements';
import { getPrefix } from '../../../lib/prefixUtil';
import { LIMIT_OTHER, LIMIT_TABLE, rankNames } from '../../../lib/sqlconsole/names';
import { completionEdit, dropEdit, typingAt } from '../../../lib/sqlconsole/typing';
import { isTableDrag, readTableDrag } from '../../../lib/table_drag';
import { applyEdit } from './editor';

const COMPLETER_ID = 'sqlConsoleTableNames';
// above every score ace gives: a keyword scores 0, a local word at most the words of the text
const TOP = 1e9;
const NAMES_CLASS = `${getPrefix()}-sqlconsole-names`;
// beside the text of a row, in px: the popup's padding and scrollbar and the gaps between the
// name, the description and the kind
const ROW_EXTRA = 64;

/**
 * What the completer reads, at the moment it needs it, so a change of the model, of the
 * connection or of its dialect is seen at the next keystroke without attaching again.
 * @typedef {Object} NameContext
 * @property {import('../../../lib/sqlconsole/names').NameList} names
 * @property {import('../../../lib/sqlconsole/typing').Dialect} dialect
 * @property {{table: string, view: string, database: string}} labels   the kind of a name, and
 *   the mark of one the database gave, in the language of the UI
 */

// Commands that choose a row of the popup: ace closes the popup itself when they are done.
// Return, Shift-Return and Tab are the popup's own keys, insertMatch is a click.
const CHOOSING = ['Return', 'Shift-Return', 'Tab', 'insertMatch'];
// Commands that change the word while the popup is open: the popup's own Backspace wraps the
// editor's backspace, so the operation carries the outer name.
const TYPING = ['insertstring', 'backspace', 'Backspace', 'del'];

/**
 * What to do with the popup when an operation of the editor ends. Pure.
 *
 *   'ask'    open the popup anew for the word before the cursor (every completer is asked)
 *   'close'  close it
 *   'keep'   leave it to ace
 *
 * Why it exists: ace filters the list it has and our rows are outside that filter, so whoever
 * opts out of ace's filter owns its two jobs: keep the list right for the word, and close the
 * popup when the word is gone. A chosen row is never asked or closed here: choosing a keyword
 * row runs a nested insertstring, and asking or closing there would leave the popup open or let
 * ace open it again (measured: Return, Tab and a click leave it closed with this rule).
 *
 * @param {Object} op
 * @param {string} [op.command]    name of the command of the operation
 * @param {boolean} op.docChanged
 * @param {boolean} op.selectionChanged
 * @param {boolean} op.active      the popup is open
 * @param {boolean} op.composing   an input method is composing: half a character is no word
 * @param {boolean} op.word        the cursor stands behind a word
 * @returns {'ask' | 'close' | 'keep'}
 */
export const popupMove = ({
  command, docChanged, selectionChanged, active, composing, word,
}) => {
  if (composing) {
    return active ? 'close' : 'keep';
  }
  if (!active) {
    return command === 'insertstring' && word ? 'ask' : 'keep';
  }
  if (!docChanged && !selectionChanged) {
    return 'keep';
  }
  if (CHOOSING.includes(command)) {
    return 'keep';
  }
  if (TYPING.includes(command)) {
    return word ? 'ask' : 'close';
  }
  return 'close';
};

const wordBefore = (line, column) => {
  let from = column;
  while (from > 0 && WORD_CHAR.test(line[from - 1])) {
    from -= 1;
  }
  return line.slice(from, column);
};

// Marks the popup for the stylesheet and makes it as wide as the widest row; its limits are in the
// stylesheet. ace's getPopup makes the popup when there is none yet, and a gather runs before ace
// places it. The columns are ace's own count, in which a full-width character takes two, as the
// popup draws it, and `ch` is one column of the popup's font. With no row of ours ace's own
// width holds again.
const fitPopup = (editor, rows) => {
  const popup = editor.completer && editor.completer.getPopup && editor.completer.getPopup();
  if (!popup) {
    return;
  }
  const columns = text => editor.session.$getStringScreenWidth(text || '')[0];
  const widest = rows.reduce((most, row) => Math.max(most,
    columns(row.caption) + columns(row.meta) + columns(row.message)), 0);
  const width = rows.length > 0 ? `calc(${widest}ch + ${ROW_EXTRA}px)` : '';
  popup.container.classList.add(NAMES_CLASS);
  if (popup.container.style.width !== width) {
    popup.container.style.width = width;
    // tryShow (ext-language_tools.js:1241) keeps the old left of an open popup whose anchor is
    // unchanged, so a wider popup could stand out of the window; without it ace places it again
    popup.anchorPos = null;
  }
};

// The editor text up to the cursor and what stands there. Offsets of an Edit are offsets into
// the whole text, so they start at the first character of the document.
const typingOf = (editor, dialect) => {
  const pos = editor.getCursorPosition();
  const { session } = editor;
  const before = session.getTextRange({ start: { row: 0, column: 0 }, end: pos });
  return { typing: typingAt(before, session.getLine(pos.row).slice(pos.column), dialect), before };
};

/**
 * Drops of table names from the model tree and from the database tree. ace itself refuses them:
 * its canAccept wants text/plain (ace.js:4014-4019), so nothing of ace's drag handling runs and
 * this is the only handler that acts. Any other drag is left alone, and so is a read-only editor.
 *   dragenter, dragover  preventDefault, dropEffect 'copy', and a caret mark where the names will
 *                        land, moved at most once per animation frame
 *   dragleave            enters and leaves are counted (the elements inside the editor fire them
 *                        too, as in ace's own handler); at 0 the mark goes
 *   drop                 dropEdit at the drop position, caret after the names, editor focused
 * The mark is gone after a drop, after a leave and, when the drag ends somewhere else (Escape, or
 * a drop outside), at the dragend of the document. The editor's own caret and selection are never
 * moved by a drag.
 */
const acceptDrops = (ace, read) => {
  const box = ace.container;
  const caretClass = `${getPrefix()}-sqlconsole-drop-caret`;
  let depth = 0;
  let caret = null;
  let frame = 0;
  let pointer = null;

  const hide = () => {
    depth = 0;
    pointer = null;
    cancelAnimationFrame(frame);
    frame = 0;
    caret && caret.remove();
    caret = null;
    document.removeEventListener('dragend', hide);
  };
  const place = () => {
    frame = 0;
    if (!caret || !pointer) {
      return;
    }
    const pos = ace.renderer.screenToTextCoordinates(pointer.x, pointer.y);
    const at = ace.renderer.textToScreenCoordinates(pos.row, pos.column);
    const rect = box.getBoundingClientRect();
    Object.assign(caret.style, {
      left: `${at.pageX - rect.left}px`,
      top: `${at.pageY - rect.top}px`,
      height: `${ace.renderer.lineHeight}px`,
    });
  };
  const over = (e) => {
    if (!isTableDrag(e.dataTransfer) || ace.getReadOnly()) {
      return false;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    pointer = { x: e.clientX, y: e.clientY };
    if (!caret) {
      caret = document.createElement('div');
      caret.className = caretClass;
      box.appendChild(caret);
      document.addEventListener('dragend', hide);
    }
    frame = frame || requestAnimationFrame(place);
    return true;
  };
  const drop = (e) => {
    if (!isTableDrag(e.dataTransfer) || ace.getReadOnly()) {
      return;
    }
    e.preventDefault();
    const refs = readTableDrag(e.dataTransfer);
    const pos = ace.renderer.screenToTextCoordinates(e.clientX, e.clientY);
    hide();
    if (refs.length === 0) {
      return;
    }
    const { dialect } = read();
    const { session } = ace;
    const line = session.getLine(pos.row);
    const before = session.getTextRange({ start: { row: 0, column: 0 }, end: pos });
    const next = line[pos.column] || '';
    const { where } = typingAt(before, line.slice(pos.column), dialect);
    applyEdit(ace, dropEdit(refs, before.length, line[pos.column - 1] || '', next, dialect, where));
    ace.focus();
  };
  box.addEventListener('dragenter', (e) => {
    if (over(e)) {
      depth += 1;
    }
  });
  box.addEventListener('dragover', over);
  box.addEventListener('dragleave', (e) => {
    if (isTableDrag(e.dataTransfer)) {
      depth -= 1;
      depth <= 0 && hide();
    }
  });
  box.addEventListener('drop', drop);
};

/**
 * Gives one query editor table names: popup rows while typing, and drops from the model tree.
 * Only this editor changes: its own new completers array is assigned, and the module-level array
 * ace shares between all editors is never touched. A second call on the same editor does nothing.
 *
 * @param {Object} ace           the editor of react-ace's onLoad
 * @param {() => NameContext} read
 */
export const attachTableNames = (ace, read) => {
  if (ace.$tableNames) {
    return;
  }
  Object.assign(ace, { $tableNames: true });
  let shown = new Set();
  // A table is expected and a name starts with what was typed: the popup lists tables and
  // nothing else. Where no name starts with it the keywords stay: after TABLE the word may be
  // IF, after FROM it may be LATERAL.
  let alone = false;

  // One popup row. skipFilter keeps it as it is, with `$score = score` and the exactMatch we
  // set (filterCompletions, ext-language_tools.js:2312-2316, leaves exactMatch alone on such
  // rows), and ace sorts by exactMatch, $score, caption (:2293-2296).
  //   caption      the physical name, whole; ace highlights the typed letters in it
  //   value        read by ace to close the popup when its only row is what was typed
  //   meta         `訂單日誌`: the display name, whole, or '' (ace then draws none); the
  //                stylesheet cuts it where the row ends
  //   message      `資料表`: the kind, and the mark of the database after a name it gave
  //   entry        what insertMatch writes: an entry knows how it is written (writeName)
  const rowOf = ({ entry }, index, table, labels) => ({
    caption: entry.name,
    value: entry.name,
    entry,
    meta: entry.display || '',
    message: [labels[entry.kind], entry.source === 'database' ? labels.database : '']
      .filter(Boolean).join(' · '),
    score: TOP - index,
    // a table is expected: above every keyword and local word (and they are not listed at all
    // when a name starts with what was typed). Elsewhere: below every row of ace that starts
    // with what was typed, so `sel` still offers `select` first
    exactMatch: table ? 1 : 0,
    skipFilter: true,
    completerId: COMPLETER_ID,
  });

  const rowsFor = (editor) => {
    const { names, dialect, labels } = read();
    const { typing } = typingOf(editor, dialect);
    const table = typing.position === 'table';
    if (editor.inMultiSelectMode || typing.where === 'comment' || typing.where === 'string'
      || (!typing.typed && !table)) {
      return [];
    }
    // away from where a table is expected, only a name that starts as typed is worth a row
    const matches = rankNames(names, typing.typed, {
      qualifier: typing.qualifier,
      limit: table ? LIMIT_TABLE : LIMIT_OTHER,
      schemaless: table,
      weaker: table,
    });
    alone = table && matches.some(match => match.group === 'name' || match.group === 'display');
    return matches.map((match, i) => rowOf(match, i, table, labels));
  };

  const completer = {
    id: COMPLETER_ID,
    // ace takes the first identifierRegexps of any completer for every completer of the editor
    // (getCompletionPrefix, :1501-1514): the prefix is then the lexer's word, `-` no longer
    // joins it and `#` does (SQL Server temporary tables)
    identifierRegexps: [WORD_CHAR],
    getCompletions(editor, session, pos, prefix, callback) {
      let rows = [];
      alone = false;
      try {
        rows = rowsFor(editor);
      } catch (e) {
        // a throw here would take the keywords and the local words down with it
        rows = [];
        alone = false;
      }
      shown = new Set(rows.map(row => row.caption));
      fitPopup(editor, rows);
      // the completer on each row is what makes ace call our insertMatch, inside one operation
      // (CompletionProvider.insertMatch, :2158), so the replacement is one undo step
      callback(null, rows.map(row => ({ ...row, completer })));
    },
    insertMatch(editor, row) {
      const { dialect } = read();
      const { typing, before } = typingOf(editor, dialect);
      applyEdit(editor, completionEdit(typing, before.length, row.entry, dialect));
    },
  };

  // Another completer of the editor, unchanged but for two things. A local word that one of our
  // rows already shows is left out, so a table typed earlier in the text is one row (ours, with
  // its display name), not two. And where our rows stand alone (`alone`) it lists nothing: the
  // user is typing a table's name there. Object.create keeps the id, the doc tooltip and
  // everything else of the original. Ours is first and answers synchronously, so `shown` and
  // `alone` are this gather's.
  const oneRowPerName = other => Object.create(other, {
    getCompletions: {
      value: (editor, session, pos, prefix, callback) => other.getCompletions(
        editor, session, pos, prefix,
        (err, items) => callback(err, items && (alone ? [] : items.filter(
          item => !(item.meta === 'local' && shown.has(item.value)))))),
    },
  });

  Object.assign(ace, { completers: [completer, ...(ace.completers || []).map(oneRowPerName)] });

  ace.on('beforeEndOperation', () => {
    const popup = ace.completer;
    const op = ace.curOp;
    if (!popup || !op) {
      return;
    }
    const pos = ace.getCursorPosition();
    const move = popupMove({
      command: op.command && op.command.name,
      docChanged: !!op.docChanged,
      selectionChanged: !!op.selectionChanged,
      active: !!popup.activated,
      composing: !!(ace.textInput && ace.textInput.inComposition),
      word: wordBefore(ace.session.getLine(pos.row), pos.column) !== '',
    });
    if (move === 'ask') {
      popup.showPopup(ace);
    } else if (move === 'close') {
      popup.detach();
    }
  });
  acceptDrops(ace, read);
};
