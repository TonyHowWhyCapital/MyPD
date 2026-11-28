// Everything the query tab does to the ace editor. The rest of the tab calls these and never
// an ace method, so a test stands in for ace with a few lines.
//
// Keys are bound inside ace: the CodeEditor wrapper swallows Enter, and window.onkeydown
// belongs to Cmd/Ctrl+S.

import { blockEdit, dropEdit, typingAt } from '../../../lib/sqlconsole/typing';

const MARK_CLASS = 'chiner-sqlconsole-mark';
const LINE_CLASS = 'chiner-sqlconsole-mark-line';

// A Range of ace, made from the one of the current selection so no ace module is imported here
const rangeOf = (ace, {
  startRow, startColumn, endRow, endColumn,
}) => {
  const range = ace.getSelectionRange().clone();
  range.setStart(startRow, startColumn);
  range.setEnd(endRow, endColumn);
  return range;
};

/**
 * What Run takes: the selected text, else all of it. A selection never widens to the whole
 * text: with several selections at once, or one that holds only blanks, the text is empty and
 * nothing runs, because someone who selected a part did not ask for the statements around it.
 * `base` is the editor offset where the text starts and `baseLine` its editor line, so a
 * unit of the plan stays a span of the editor.
 * @returns {{text: string, base: number, baseLine: number, scope: 'selection'|'all',
 *   editorText: string}}  editorText is the whole text of the editor at this moment
 */
export const readSource = (ace) => {
  const editorText = ace.getValue();
  if (ace.selection.isEmpty() && !ace.inMultiSelectMode) {
    return {
      text: editorText, base: 0, baseLine: 1, scope: 'all', editorText,
    };
  }
  const range = ace.getSelectionRange();
  const text = ace.inMultiSelectMode ? '' : ace.session.getTextRange(range);
  return {
    text,
    base: ace.session.doc.positionToIndex(range.start),
    baseLine: range.start.row + 1,
    scope: 'selection',
    editorText,
  };
};

/**
 * Cmd/Ctrl+Enter inside the editor calls `run`, once for each press: a key that is held down
 * repeats, and the repeats that arrive after a short run has ended would start it again.
 */
export const bindRunKey = (ace, run) => {
  let repeated = false;
  const input = ace.textInput && ace.textInput.getElement && ace.textInput.getElement();
  if (input) {
    input.addEventListener('keydown', (e) => {
      repeated = e.repeat;
    }, true);
  }
  ace.commands.addCommand({
    name: 'sqlConsoleRun',
    bindKey: { win: 'Ctrl-Enter', mac: 'Command-Enter' },
    exec: () => !repeated && run(),
  });
};

/** The editor measures itself again: after the tab was hidden, or its box changed size. */
export const resizeEditor = (ace) => {
  ace.resize(true);
};

export const clearMarks = (ace) => {
  const { session } = ace;
  (session.$sqlConsoleMarkers || []).forEach(id => session.removeMarker(id));
  session.$sqlConsoleMarkers = [];
  session.clearAnnotations();
};

/**
 * Marks where statements failed: a sign in the gutter that carries the message of the
 * database, and the place (or the whole line) underlined. Takes the marks of before away.
 * @param {import('../../../lib/sqlconsole/marks').Marks} marks
 */
export const showMarks = (ace, marks) => {
  clearMarks(ace);
  if (marks.ranges.length === 0) {
    return;
  }
  const { session } = ace;
  session.setAnnotations(marks.annotations);
  session.$sqlConsoleMarkers = marks.ranges.map(range => session.addMarker(
    rangeOf(ace, range), range.wholeLine ? LINE_CLASS : MARK_CLASS,
    range.wholeLine ? 'fullLine' : 'text'));
};

/** Selects a span of the editor text, brings it into view and gives the editor the focus. */
export const selectSpan = (ace, span) => {
  const { doc } = ace.session;
  const from = doc.indexToPosition(span.start);
  const to = doc.indexToPosition(span.end);
  ace.selection.setSelectionRange(rangeOf(ace, {
    startRow: from.row, startColumn: from.column, endRow: to.row, endColumn: to.column,
  }));
  ace.scrollToLine(from.row, true, true, () => {});
  ace.focus();
};

/** Brings a row into view without moving the cursor. */
export const revealRow = (ace, row) => {
  ace.scrollToLine(row, true, true, () => {});
};

/**
 * Replaces the span of an Edit and puts the caret where it says. The completer, the drop and the
 * inserts of the database tree change the text this one way.
 * @param {Object} ace
 * @param {{from: number, to: number, text: string, caret: number}} edit
 */
export const applyEdit = (ace, edit) => {
  const { doc } = ace.session;
  ace.session.replace(
    { start: doc.indexToPosition(edit.from), end: doc.indexToPosition(edit.to) }, edit.text);
  ace.selection.moveToPosition(doc.indexToPosition(edit.caret));
};

/**
 * Runs `change` as one undo step of its own. ace joins consecutive changes into one step while
 * they come close together (the session's mergeUndoDeltas), so a name inserted a moment after
 * typing would be undone along with it. Marking the group before and after, inside an operation
 * of its own command name, makes Ctrl+Z take back exactly this change and nothing typed before or
 * after it. The text goes through ace, never through the draft: react-ace's setValue would drop
 * the undo history, and the change event then updates the draft as it does for typing.
 * @param {Object} ace
 * @param {string} name   the command the operation is of
 * @param {() => void} change
 */
const asOneStep = (ace, name, change) => {
  ace.session.markUndoGroup();
  ace.startOperation({ command: { name } });
  change();
  ace.endOperation();
  ace.session.markUndoGroup();
};

/**
 * Names at the cursor, spaced like a drop and written by their own rule (writeName). A read-only
 * editor is left alone.
 * @param {Object} ace
 * @param {import('../../../lib/sqlconsole/names').NameRef[]} refs
 * @param {string} dialect
 */
export const insertNames = (ace, refs, dialect) => {
  if (ace.getReadOnly()) {
    return;
  }
  const { session } = ace;
  const pos = ace.getCursorPosition();
  const line = session.getLine(pos.row);
  const before = session.getTextRange({ start: { row: 0, column: 0 }, end: pos });
  const { where } = typingAt(before, line.slice(pos.column), dialect);
  asOneStep(ace, 'catalogInsert', () => applyEdit(ace, dropEdit(
    refs, before.length, line[pos.column - 1] || '', line[pos.column] || '', dialect, where)));
  ace.focus();
};

/**
 * A generated statement at the cursor, on lines of its own, replacing a selection. Never run:
 * the user finishes it and runs it, through the question that exists for dangerous ones.
 * @param {Object} ace
 * @param {string} text
 */
export const insertStatement = (ace, text) => {
  if (ace.getReadOnly()) {
    return;
  }
  const { session } = ace;
  const range = ace.getSelectionRange();
  const { doc } = session;
  asOneStep(ace, 'catalogInsert', () => applyEdit(ace, blockEdit(
    doc.positionToIndex(range.start),
    doc.positionToIndex(range.end),
    session.getLine(range.start.row).slice(0, range.start.column),
    session.getLine(range.end.row).slice(range.end.column),
    text)));
  ace.focus();
};
