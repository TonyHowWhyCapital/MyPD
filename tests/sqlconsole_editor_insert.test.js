/**
 * @jest-environment jsdom
 */
// The inserts of the database tree, into the real ace editor (ace-builds 1.43.2 runs in jsdom):
// what matters is what Ctrl+Z takes back, which only ace's own undo manager can say.
import { insertNames } from '../src/app/container/sqlconsole/editor';
import { STYLES } from './sqlconsole_catalog_fixtures';

// react-ace brings ace-builds; the tests use the editor itself
// eslint-disable-next-line import/no-extraneous-dependencies
const ace = require('ace-builds/src-noconflict/ace');

const database = (parts, style = STYLES.postgresql) => ({ source: 'database', parts, style });

const editorWith = (text, cursor = text.length) => {
  const box = document.createElement('div');
  document.body.appendChild(box);
  const editor = ace.edit(box);
  editor.setValue(text, 1);
  editor.session.getUndoManager().reset();
  editor.moveCursorToPosition(editor.session.doc.indexToPosition(cursor));
  // what the calls above began is over; a user's click starts from an editor at rest
  editor.endOperation();
  return editor;
};
const type = (editor, text) => Array.from(text).forEach(c => editor.execCommand('insertstring', c));
const undo = editor => editor.execCommand('undo');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('insert names at the cursor of the editor', () => {
  test('writes them as stored, spaced as a drop is, with the caret after them', () => {
    const editor = editorWith('select * from ');
    insertNames(editor, [database(['sales', 'Orders'])], 'mssql');
    expect(editor.getValue()).toBe('select * from sales."Orders"');
    expect(editor.getCursorPosition()).toEqual({ row: 0, column: 28 });
    insertNames(editor, [database(['a']), database(['b'])], 'mssql');
    expect(editor.getValue()).toBe('select * from sales."Orders" a, b');
  });

  test('in the middle of a line, with blanks only where the neighbours would glue', () => {
    const editor = editorWith('select  from t', 7);
    insertNames(editor, [database(['id'])], 'postgresql');
    expect(editor.getValue()).toBe('select id from t');
    const glued = editorWith('(a)', 3);
    insertNames(glued, [database(['b'])], 'postgresql');
    expect(glued.getValue()).toBe('(a) b');
  });

  test('in a comment or a string they are plain text, as a drop writes them', () => {
    const editor = editorWith('-- the table ');
    insertNames(editor, [database(['sales', 'Orders'])], 'postgresql');
    expect(editor.getValue()).toBe('-- the table sales.Orders');
  });

  test('one undo takes back exactly the insert, whatever was typed just before or after it', () => {
    const editor = editorWith('select ');
    type(editor, '* from ');
    insertNames(editor, [database(['Orders'])], 'postgresql');
    type(editor, ' where');
    expect(editor.getValue()).toBe('select * from "Orders" where');
    undo(editor);
    expect(editor.getValue()).toBe('select * from "Orders"');
    undo(editor);
    expect(editor.getValue()).toBe('select * from ');
    undo(editor);
    expect(editor.getValue()).toBe('select ');
  });

  test('two inserts in a row are two steps', () => {
    const editor = editorWith('select ');
    insertNames(editor, [database(['a'])], 'postgresql');
    insertNames(editor, [database(['b'])], 'postgresql');
    expect(editor.getValue()).toBe('select a b');
    undo(editor);
    expect(editor.getValue()).toBe('select a');
    undo(editor);
    expect(editor.getValue()).toBe('select ');
  });

  test('the undo history of what was typed before is kept: it is never a set of the whole text', () => {
    const editor = editorWith('');
    type(editor, 'select ');
    insertNames(editor, [database(['id'])], 'postgresql');
    expect(editor.session.getUndoManager().hasUndo()).toBe(true);
    undo(editor);
    undo(editor);
    expect(editor.getValue()).toBe('');
  });

  test('a read-only editor is left alone', () => {
    const editor = editorWith('select ');
    editor.setReadOnly(true);
    insertNames(editor, [database(['id'])], 'postgresql');
    expect(editor.getValue()).toBe('select ');
  });

  test('the completion popup that was open is closed by it, as by any change of the text', () => {
    const editor = editorWith('select * from ord');
    const closed = [];
    editor.on('beforeEndOperation', () => closed.push(editor.curOp.command.name));
    insertNames(editor, [database(['x'])], 'postgresql');
    expect(closed).toEqual(['catalogInsert']);
  });
});

describe('insert a statement at the cursor of the editor', () => {
  // eslint-disable-next-line global-require
  const { insertStatement } = require('../src/app/container/sqlconsole/editor');
  const statement = 'SELECT a\nFROM t;';

  test('on a line of its own: after text it starts one, before text it ends one', () => {
    const editor = editorWith('SELECT 1;');
    insertStatement(editor, statement);
    expect(editor.getValue()).toBe(`SELECT 1;\n${statement}`);
    expect(editor.getCursorPosition()).toEqual({ row: 2, column: 7 });
    const middle = editorWith('ab\ncd', 2);
    insertStatement(middle, statement);
    expect(middle.getValue()).toBe(`ab\n${statement}\ncd`);
  });

  test('replaces a selection', () => {
    const editor = editorWith('x SELECT 1 y', 0);
    editor.selection.setSelectionRange({
      start: { row: 0, column: 2 }, end: { row: 0, column: 10 },
    });
    insertStatement(editor, 'SELECT 2;');
    expect(editor.getValue()).toBe('x \nSELECT 2;\n y');
  });

  test('is one step of its own for the undo, and is never run', () => {
    const editor = editorWith('');
    type(editor, 'select 1;');
    insertStatement(editor, statement);
    type(editor, ' --');
    undo(editor);
    expect(editor.getValue()).toBe(`select 1;\n${statement}`);
    undo(editor);
    expect(editor.getValue()).toBe('select 1;');
  });

  test('a read-only editor is left alone', () => {
    const editor = editorWith('x');
    editor.setReadOnly(true);
    insertStatement(editor, statement);
    expect(editor.getValue()).toBe('x');
  });
});
