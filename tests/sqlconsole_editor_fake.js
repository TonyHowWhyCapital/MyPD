// A stand-in for the ace editor of one query tab, as far as tableNames.js reads and writes it, and
// what the tests of its popup and of its drops share. Not a test: jest reads only *.test.js.
import { WORD_CHAR } from '../src/lib/ddl_statements';
import { modelNames } from '../src/lib/sqlconsole/names';
import { attachTableNames } from '../src/app/container/sqlconsole/tableNames';

export const model = {
  entities: [
    { id: '1', defKey: 'orders', defName: '訂單' },
    { id: '2', defKey: 'order_items', defName: '訂單明細' },
    { id: '3', defKey: 'Order Details' },
    { id: '4', defKey: 'dbo.OrderLog', defName: '訂單日誌' },
    { id: '5', defKey: 'dbo.Customers', defName: '客戶' },
    { id: '6', defKey: 'user_selections', defName: '使用者選擇' },
    { id: '7', defKey: 'a_very_long_display', defName: '一個非常非常非常非常非常非常非常非常非常非常非常非常長的顯示名稱' },
  ],
  views: [{ id: '8', defKey: 'v_order_summary', defName: '訂單彙總' }],
  logicEntities: [{ id: '9', defKey: 'order_draft', defName: '草稿' }],
};
export const LABELS = { table: 'table', view: 'view' };

// ace's count of screen columns: a full-width character takes two
export const screenColumns = text => [...(text || '')].reduce((n, c) => n + (/[ᄀ-ￜ]/.test(c) ? 2 : 1), 0);

export const makeEditor = (marked, shared = []) => {
  const at = marked.indexOf('|');
  const state = { text: marked.replace('|', ''), cursor: at < 0 ? marked.length : at };
  const lines = () => state.text.split('\n');
  const position = (i) => {
    const before = state.text.slice(0, i);
    return { row: (before.match(/\n/g) || []).length, column: i - (before.lastIndexOf('\n') + 1) };
  };
  const index = ({ row, column }) => lines().slice(0, row)
    .reduce((n, l) => n + l.length + 1, 0) + column;
  const listeners = {};
  const container = document.createElement('div');
  // jsdom 11 drops a width written with calc(), which Chromium keeps as written
  Object.defineProperty(container, 'style', { value: { width: '' } });
  const popup = { container, anchorPos: { top: 0, left: 0 } };
  const editor = {
    state,
    completers: shared,
    completer: {
      activated: false, showPopup: jest.fn(), detach: jest.fn(), getPopup: () => popup,
    },
    curOp: null,
    inMultiSelectMode: false,
    textInput: { inComposition: false },
    getCursorPosition: () => position(state.cursor),
    session: {
      getLine: row => lines()[row] || '',
      getTextRange: r => state.text.slice(index(r.start), index(r.end)),
      $getStringScreenWidth: text => [screenColumns(text)],
      doc: { positionToIndex: index, indexToPosition: position },
      replace: (r, text) => {
        state.text = state.text.slice(0, index(r.start)) + text + state.text.slice(index(r.end));
      },
    },
    selection: { moveToPosition: (pos) => { state.cursor = index(pos); } },
    // a point of the screen is a column and a row: x characters across, y lines down
    renderer: {
      lineHeight: 20,
      screenToTextCoordinates: jest.fn((x, y) => ({ row: y, column: x })),
      textToScreenCoordinates: (row, column) => ({ pageX: 100 + column * 10, pageY: 50 + row * 20 }),
    },
    container: document.createElement('div'),
    readOnly: false,
    getReadOnly: () => editor.readOnly,
    on: (name, fn) => { listeners[name] = (listeners[name] || []).concat(fn); },
    emit: name => (listeners[name] || []).forEach(fn => fn()),
    focus: jest.fn(),
    // what ends an operation: the command ace ran, and what it changed
    endOperation: (command, changed = { docChanged: true }) => {
      editor.curOp = { command: { name: command }, ...changed };
      editor.emit('beforeEndOperation');
      editor.curOp = null;
    },
    text: () => `${state.text.slice(0, state.cursor)}|${state.text.slice(state.cursor)}`,
  };
  return editor;
};

// what the connection of the tab says, changed by the tests like the user changes it
export const tab = { context: null };
export const read = () => tab.context;

export const keywords = {
  id: 'keywordCompleter',
  getCompletions: (editor, session, pos, prefix, callback) => callback(null, ['select', 'from',
    'order', 'group'].map(name => ({ name, value: name, score: 0, meta: 'keyword' }))),
};
export const words = {
  id: 'textCompleter',
  getCompletions: (editor, session, pos, prefix, callback) => callback(null, [
    { caption: 'orders', value: 'orders', score: 3, meta: 'local' },
    { caption: 'amount', value: 'amount', score: 2, meta: 'local' },
  ]),
};

export const attach = (marked, dialect = 'mssql') => {
  tab.context = { names: modelNames(model), dialect, labels: LABELS };
  const shared = [words, keywords];
  const editor = makeEditor(marked, shared);
  attachTableNames(editor, read);
  return { editor, shared };
};

export const wordBefore = (editor) => {
  const { row, column } = editor.getCursorPosition();
  const line = editor.session.getLine(row);
  let from = column;
  while (from > 0 && WORD_CHAR.test(line[from - 1])) {
    from -= 1;
  }
  return line.slice(from, column);
};

// every completer of the editor in its order, as ace's gatherCompletions asks them
export const gather = (editor) => {
  let matches = [];
  editor.completers.forEach((completer) => {
    completer.getCompletions(editor, editor.session, editor.getCursorPosition(),
      wordBefore(editor), (err, items) => { matches = matches.concat(items || []); });
  });
  return matches;
};

// A copy of what ace does with the gathered rows: FilteredList.setFilter and filterCompletions
// of ext-language_tools.js (1.43.2). A row with skipFilter is kept with `$score = score` and its
// own exactMatch; the others are matched against the word, by substring or by letters in order.
export const aceList = (editor) => {
  const needle = wordBefore(editor);
  const lower = needle.toLowerCase();
  const upper = needle.toUpperCase();
  const kept = [];
  gather(editor).map(item => ({ ...item })).forEach((item) => {
    if (item.skipFilter) {
      item.$score = item.score;
      kept.push(item);
      return;
    }
    const caption = item.caption || item.value;
    let penalty = 0;
    const whole = caption.toLowerCase().indexOf(lower);
    if (whole > -1) {
      penalty = whole;
    } else {
      let last = -1;
      for (let j = 0; j < needle.length; j += 1) {
        const i1 = caption.indexOf(lower[j], last + 1);
        const i2 = caption.indexOf(upper[j], last + 1);
        const found = (i1 >= 0) ? ((i2 < 0 || i1 < i2) ? i1 : i2) : i2;
        if (found < 0) {
          return;
        }
        if (found - last - 1 > 0) {
          penalty += (last === -1 ? 10 : 0) + found - last - 1;
        }
        last = found;
      }
    }
    item.exactMatch = penalty ? 0 : 1;
    item.$score = (item.score || 0) - penalty;
    kept.push(item);
  });
  return kept.sort((a, b) => b.exactMatch - a.exactMatch || b.$score - a.$score
    || (a.caption || a.value).localeCompare(b.caption || b.value))
    .map(item => item.caption || item.value);
};

export const rows = editor => gather(editor).filter(item => item.completerId === 'sqlConsoleTableNames');
