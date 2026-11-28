/**
 * @jest-environment jsdom
 */
import { WORD_CHAR } from '../src/lib/ddl_statements';
import { modelNames } from '../src/lib/sqlconsole/names';
import { attachTableNames, popupMove } from '../src/app/container/sqlconsole/tableNames';

const model = {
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
const LABELS = { table: 'table', view: 'view' };

// a stand-in for the ace editor of one query tab, as far as tableNames.js reads and writes it
const makeEditor = (marked, shared = []) => {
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
  const editor = {
    state,
    completers: shared,
    completer: { activated: false, showPopup: jest.fn(), detach: jest.fn() },
    curOp: null,
    inMultiSelectMode: false,
    textInput: { inComposition: false },
    getCursorPosition: () => position(state.cursor),
    session: {
      getLine: row => lines()[row] || '',
      getTextRange: r => state.text.slice(index(r.start), index(r.end)),
      doc: { positionToIndex: index, indexToPosition: position },
      replace: (r, text) => {
        state.text = state.text.slice(0, index(r.start)) + text + state.text.slice(index(r.end));
      },
    },
    selection: { moveToPosition: (pos) => { state.cursor = index(pos); } },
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
let context;
const read = () => context;

const keywords = {
  id: 'keywordCompleter',
  getCompletions: (editor, session, pos, prefix, callback) => callback(null, ['select', 'from',
    'order', 'group'].map(name => ({ name, value: name, score: 0, meta: 'keyword' }))),
};
const words = {
  id: 'textCompleter',
  getCompletions: (editor, session, pos, prefix, callback) => callback(null, [
    { caption: 'orders', value: 'orders', score: 3, meta: 'local' },
    { caption: 'amount', value: 'amount', score: 2, meta: 'local' },
  ]),
};

const attach = (marked, dialect = 'mssql') => {
  context = { names: modelNames(model), dialect, labels: LABELS };
  const shared = [words, keywords];
  const editor = makeEditor(marked, shared);
  attachTableNames(editor, read);
  return { editor, shared };
};

const wordBefore = (editor) => {
  const { row, column } = editor.getCursorPosition();
  const line = editor.session.getLine(row);
  let from = column;
  while (from > 0 && WORD_CHAR.test(line[from - 1])) {
    from -= 1;
  }
  return line.slice(from, column);
};

// every completer of the editor in its order, as ace's gatherCompletions asks them
const gather = (editor) => {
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
const aceList = (editor) => {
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

const rows = editor => gather(editor).filter(item => item.completerId === 'sqlConsoleTableNames');

describe('attachTableNames: this editor and no other', () => {
  test('the editor gets an array of its own, ours first, and the shared array is as it was', () => {
    const { editor, shared } = attach('select * from ord|');
    expect(shared).toEqual([words, keywords]);
    expect(editor.completers).not.toBe(shared);
    expect(editor.completers).toHaveLength(3);
    expect(editor.completers[0].id).toBe('sqlConsoleTableNames');
    expect(editor.completers.slice(1).map(c => c.id)).toEqual(['textCompleter', 'keywordCompleter']);
  });

  test('the word ace filters by is the word of the lexer', () => {
    const { editor } = attach('select * from ord|');
    expect(editor.completers[0].identifierRegexps).toEqual([WORD_CHAR]);
    expect(editor.completers[0].triggerCharacters).toBeUndefined();
  });

  test('a second call on the same editor changes nothing', () => {
    const { editor } = attach('select * from ord|');
    const first = editor.completers;
    attachTableNames(editor, read);
    expect(editor.completers).toBe(first);
    expect(editor.completers).toHaveLength(3);
  });

  test('an editor without completers of its own still gets ours', () => {
    const editor = makeEditor('select * from ord|', undefined);
    context = { names: modelNames(model), dialect: 'mssql', labels: LABELS };
    attachTableNames(editor, read);
    expect(editor.completers.map(c => c.id)).toEqual(['sqlConsoleTableNames']);
  });

  test('the other completers still answer, the same as before', () => {
    const { editor } = attach('select * from x|');
    const items = gather(editor).filter(item => item.completerId !== 'sqlConsoleTableNames');
    expect(items.map(item => item.value)).toEqual(['orders', 'amount', 'select', 'from', 'order',
      'group']);
  });
});

describe('the rows of the popup', () => {
  test('a table is expected: the closest names, best first, with the fields ace reads', () => {
    const { editor } = attach('select * from ord|');
    const found = rows(editor);
    expect(found.map(row => row.caption)).toEqual(['orders', 'dbo.OrderLog', 'order_items',
      'Order Details', 'v_order_summary']);
    expect(found[0]).toMatchObject({
      caption: 'orders',
      value: 'orders',
      meta: '訂單 · table',
      skipFilter: true,
      exactMatch: 1,
      completerId: 'sqlConsoleTableNames',
    });
    expect(found[0].completer).toBe(editor.completers[0]);
    const scores = found.map(row => row.score);
    expect(scores).toEqual(scores.slice().sort((a, b) => b - a));
    expect(new Set(scores).size).toBe(scores.length);
  });

  test('the grey text names the kind, and a long display name is cut', () => {
    const { editor } = attach('select * from a_very|');
    expect(rows(editor)[0].meta).toMatch(/^一個非常.*… · table$/);
    expect(rows(editor)[0].meta.split(' · ')[0]).toHaveLength(24);
    const view = attach('select * from v_order|');
    expect(rows(view.editor)[0].meta).toBe('訂單彙總 · view');
    const bare = attach('select * from orderdet|');
    expect(rows(bare.editor)[0].meta).toBe('table');
  });

  test('a view is offered with the tables, a logic entity is not', () => {
    const { editor } = attach('select * from v_order_su|');
    expect(rows(editor).map(row => row.caption)).toEqual(['v_order_summary']);
    expect(rows(attach('select * from order_draf|').editor)).toEqual([]);
  });

  test('the display name finds the table, and the row still names the physical one', () => {
    const { editor } = attach('select * from 訂單|');
    const found = rows(editor);
    expect(found[0]).toMatchObject({ caption: 'orders', value: 'orders' });
    expect(found.map(row => row.caption)).toContain('dbo.OrderLog');
  });

  test('a misspelt name finds the table', () => {
    const { editor } = attach('select * from oredrs|');
    expect(rows(editor).map(row => row.caption)).toEqual(['orders']);
  });

  test('where a table is not expected the rows are offered below what starts as typed', () => {
    const { editor } = attach('select * from t where x = ord|');
    const found = rows(editor);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every(row => row.exactMatch === 0)).toBe(true);
  });

  test('elsewhere at most 12 rows, where a table is expected at most 50', () => {
    const many = { entities: Array.from({ length: 80 }, (v, i) => ({ id: `${i}`, defKey: `t_${i}` })) };
    context = { names: modelNames(many), dialect: 'mssql', labels: LABELS };
    const table = makeEditor('select * from t|', []);
    attachTableNames(table, read);
    expect(rows(table)).toHaveLength(50);
    const other = makeEditor('select t|', []);
    attachTableNames(other, read);
    expect(rows(other)).toHaveLength(12);
  });

  test('nothing is typed after FROM: every name, alphabetically; elsewhere nothing', () => {
    const { editor } = attach('select * from |');
    expect(rows(editor).map(row => row.caption).slice(0, 3)).toEqual(['a_very_long_display',
      'dbo.Customers', 'dbo.OrderLog']);
    expect(rows(attach('select |').editor)).toEqual([]);
  });

  test('a typed qualifier keeps to its schema, and the row is the whole name', () => {
    const { editor } = attach('select * from dbo.Or|');
    // `Or` is in `Customers` in this order, which is a match of the third kind
    expect(rows(editor).map(row => row.caption)).toEqual(['dbo.OrderLog', 'dbo.Customers']);
    expect(rows(attach('select * from dbo.Orde|').editor).map(row => row.caption))
      .toEqual(['dbo.OrderLog']);
    expect(rows(attach('select * from dbo.|').editor).map(row => row.caption))
      .toEqual(['dbo.Customers', 'dbo.OrderLog']);
    expect(rows(attach('select * from nope.Or|').editor)).toEqual([]);
  });

  test.each([
    ['-- ord|', 'a comment'],
    ['select 1 /* ord|', 'a block comment'],
    ["select * from 'ord|", 'a string'],
    ['select $$ ord|', 'a dollar string'],
  ])('%s: no rows in %s', (text) => {
    expect(rows(attach(text, 'postgresql').editor)).toEqual([]);
  });

  test('a quoted name is a name where the dialect says so', () => {
    expect(rows(attach('select * from "ord|', 'postgresql').editor).map(row => row.caption))
      .toContain('orders');
    expect(rows(attach('select * from [ord|', 'mssql').editor).map(row => row.caption))
      .toContain('orders');
    expect(rows(attach('select * from "ord|', 'mysql').editor)).toEqual([]);
    expect(rows(attach('select * from `ord|', 'mysql').editor).map(row => row.caption))
      .toContain('orders');
  });

  test('keywords and local words stay as they are in a comment', () => {
    const { editor } = attach('-- ord|');
    expect(gather(editor).map(item => item.value || item.caption)).toEqual(['orders', 'amount',
      'select', 'from', 'order', 'group']);
  });

  test('with several cursors the editor is left to ace', () => {
    const { editor } = attach('select * from ord|');
    editor.inMultiSelectMode = true;
    expect(rows(editor)).toEqual([]);
  });

  test('an error while answering gives no rows and leaves the other completers alone', () => {
    const { editor } = attach('select * from ord|');
    context = { get names() { throw new Error('boom'); }, dialect: 'mssql', labels: LABELS };
    expect(rows(editor)).toEqual([]);
    expect(gather(editor).map(item => item.value)).toEqual(['orders', 'amount', 'select', 'from',
      'order', 'group']);
  });

  test('a word of the text that a table row shows is listed once, ours', () => {
    const { editor } = attach('select * from ord|');
    const local = gather(editor).filter(item => item.meta === 'local');
    expect(local.map(item => item.value)).toEqual(['amount']);
    expect(gather(editor).filter(item => item.caption === 'orders')).toHaveLength(1);
  });

  test('a word of the text is kept where no row of ours shows it', () => {
    const { editor } = attach('select * from zzz|');
    expect(gather(editor).filter(item => item.meta === 'local').map(item => item.value))
      .toEqual(['orders', 'amount']);
  });
});

describe('the order ace gives the rows, with a keyword among them', () => {
  test('where a table is expected the tables come before the keywords', () => {
    const { editor } = attach('select * from ord|');
    expect(aceList(editor).slice(0, 5)).toEqual(['orders', 'dbo.OrderLog', 'order_items',
      'Order Details', 'v_order_summary']);
    expect(aceList(editor)).toContain('order');
    expect(aceList(editor).indexOf('order')).toBeGreaterThan(4);
  });

  test('`sel` at the start of a line still offers `select` first', () => {
    const { editor } = attach('sel|');
    const listed = aceList(editor);
    expect(listed[0]).toBe('select');
    expect(listed).toContain('user_selections');
  });

  test('after a word that is no table position `sel` still offers `select` first', () => {
    const { editor } = attach('select 1 from t where sel|');
    expect(aceList(editor)[0]).toBe('select');
  });

  test('the same list as ace would filter, by the word it filters by', () => {
    const { editor } = attach('select * from dbo.Or|');
    expect(aceList(editor)[0]).toBe('dbo.OrderLog');
  });
});

describe('choosing a row', () => {
  const choose = (editor, caption) => {
    const row = rows(editor).find(r => r.caption === caption);
    row.completer.insertMatch(editor, row);
  };

  test('the word typed is replaced by the name, and the caret goes after it', () => {
    const { editor } = attach('select * from ord| where x');
    choose(editor, 'orders');
    expect(editor.text()).toBe('select * from orders| where x');
  });

  test('a name that needs quotes is written in the style of the dialect', () => {
    const { editor } = attach('select * from orderdet|');
    choose(editor, 'Order Details');
    expect(editor.text()).toBe('select * from [Order Details]|');
  });

  test('an opener typed and the closer ace paired give one pair of quotes', () => {
    const { editor } = attach('select * from [Ord|]');
    choose(editor, 'dbo.OrderLog');
    expect(editor.text()).toBe('select * from [dbo].[OrderLog]|');
  });

  test('a typed qualifier stays and the rest is written', () => {
    const { editor } = attach('select * from dbo.Or|');
    choose(editor, 'dbo.OrderLog');
    expect(editor.text()).toBe('select * from dbo.OrderLog|');
  });

  test('a connection switched between two picks is written in its own style', () => {
    const { editor } = attach('select * from "Ord|"', 'postgresql');
    choose(editor, 'orders');
    expect(editor.text()).toBe('select * from "orders"|');
    editor.state.text = 'select * from `Ord';
    editor.state.cursor = editor.state.text.length;
    context = { ...context, dialect: 'mysql' };
    choose(editor, 'orders');
    expect(editor.text()).toBe('select * from `orders`|');
  });

  test('on the second line the offsets are the editor\'s', () => {
    const { editor } = attach('select 1;\nselect * from ord|');
    choose(editor, 'orders');
    expect(editor.text()).toBe('select 1;\nselect * from orders|');
  });
});

describe('popupMove: what happens to the popup when an operation ends', () => {
  const move = fields => popupMove({
    command: 'insertstring', docChanged: true, selectionChanged: true, active: false,
    composing: false, word: true, ...fields,
  });

  test.each([
    ['composing, the popup open', { composing: true, active: true }, 'close'],
    ['composing, the popup closed', { composing: true, active: false }, 'keep'],
    ['open, nothing changed (Up, Down)', {
      active: true, command: 'Down', docChanged: false, selectionChanged: false,
    }, 'keep'],
    ['open, Return', { active: true, command: 'Return' }, 'keep'],
    ['open, Shift-Return', { active: true, command: 'Shift-Return' }, 'keep'],
    ['open, Tab', { active: true, command: 'Tab' }, 'keep'],
    ['open, a click on a row', { active: true, command: 'insertMatch' }, 'keep'],
    ['open, a letter typed', { active: true, command: 'insertstring' }, 'ask'],
    ['open, a letter typed and no word', { active: true, command: 'insertstring', word: false }, 'close'],
    ['open, Backspace and a word left', { active: true, command: 'Backspace' }, 'ask'],
    ['open, backspace and no word left', { active: true, command: 'backspace', word: false }, 'close'],
    ['open, del and a word', { active: true, command: 'del' }, 'ask'],
    ['open, an arrow key', { active: true, command: 'gotoleft' }, 'close'],
    ['open, a paste', { active: true, command: 'paste' }, 'close'],
    ['open, an undo', { active: true, command: 'undo' }, 'close'],
    ['closed, a letter typed behind a word', { command: 'insertstring' }, 'ask'],
    ['closed, a blank typed', { command: 'insertstring', word: false }, 'keep'],
    ['closed, a backspace', { command: 'backspace' }, 'keep'],
    ['closed, a paste', { command: 'paste' }, 'keep'],
    ['closed, an arrow key', { command: 'gotoleft', docChanged: false }, 'keep'],
  ])('%s: %s', (title, fields, expected) => {
    expect(move(fields)).toBe(expected);
  });
});

describe('the popup is asked again after every keystroke', () => {
  test('a letter typed while the popup is closed opens it', () => {
    const { editor } = attach('select * from o|');
    editor.endOperation('insertstring');
    expect(editor.completer.showPopup).toHaveBeenCalledTimes(1);
    expect(editor.completer.showPopup).toHaveBeenCalledWith(editor);
    expect(editor.completer.detach).not.toHaveBeenCalled();
  });

  test('a letter typed while it is open asks again, a blank closes it', () => {
    const { editor } = attach('select * from or|');
    editor.completer.activated = true;
    editor.endOperation('insertstring');
    expect(editor.completer.showPopup).toHaveBeenCalledTimes(1);
    editor.state.text += ' ';
    editor.state.cursor += 1;
    editor.endOperation('insertstring');
    expect(editor.completer.detach).toHaveBeenCalledTimes(1);
    expect(editor.completer.showPopup).toHaveBeenCalledTimes(1);
  });

  test('Backspace asks again while a word is left and closes when none is', () => {
    const { editor } = attach('select * from o|');
    editor.completer.activated = true;
    editor.endOperation('Backspace');
    expect(editor.completer.showPopup).toHaveBeenCalledTimes(1);
    editor.state.text = 'select * from ';
    editor.state.cursor = editor.state.text.length;
    editor.endOperation('Backspace');
    expect(editor.completer.detach).toHaveBeenCalledTimes(1);
  });

  test.each(['Return', 'Tab', 'insertMatch', 'Shift-Return'])('choosing a row (%s) is left to ace', (name) => {
    const { editor } = attach('select * from orders|');
    editor.completer.activated = true;
    editor.endOperation(name);
    expect(editor.completer.showPopup).not.toHaveBeenCalled();
    expect(editor.completer.detach).not.toHaveBeenCalled();
  });

  test('Up and Down in the popup leave the list as it is', () => {
    const { editor } = attach('select * from or|');
    editor.completer.activated = true;
    editor.endOperation('Down', {});
    expect(editor.completer.showPopup).not.toHaveBeenCalled();
    expect(editor.completer.detach).not.toHaveBeenCalled();
  });

  test('an arrow key or a paste closes it', () => {
    const { editor } = attach('select * from or|');
    editor.completer.activated = true;
    editor.endOperation('gotoleft', { selectionChanged: true });
    editor.endOperation('paste');
    expect(editor.completer.detach).toHaveBeenCalledTimes(2);
    expect(editor.completer.showPopup).not.toHaveBeenCalled();
  });

  test('text an input method writes is asked for at every step, and half a character is not', () => {
    const { editor } = attach('select * from d|');
    editor.completer.activated = true;
    editor.textInput.inComposition = true;
    editor.endOperation('insertstring');
    expect(editor.completer.detach).toHaveBeenCalledTimes(1);
    expect(editor.completer.showPopup).not.toHaveBeenCalled();
    editor.completer.activated = false;
    editor.textInput.inComposition = false;
    editor.state.text = 'select * from 訂單';
    editor.state.cursor = editor.state.text.length;
    editor.endOperation('insertstring');
    expect(editor.completer.showPopup).toHaveBeenCalledTimes(1);
    expect(rows(editor)[0].caption).toBe('orders');
  });

  test('an editor without a popup yet, or an operation without a command, is left alone', () => {
    const { editor } = attach('select * from o|');
    editor.completer = null;
    expect(() => editor.endOperation('insertstring')).not.toThrow();
    editor.completer = { activated: false, showPopup: jest.fn(), detach: jest.fn() };
    editor.curOp = null;
    editor.emit('beforeEndOperation');
    expect(editor.completer.showPopup).not.toHaveBeenCalled();
  });
});
