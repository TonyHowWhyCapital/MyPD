/**
 * @jest-environment jsdom
 */
import { WORD_CHAR } from '../src/lib/ddl_statements';
import { modelNames } from '../src/lib/sqlconsole/names';
import { attachTableNames, popupMove } from '../src/app/container/sqlconsole/tableNames';
import {
  aceList, attach, gather, keywords, LABELS, makeEditor, model, read, rows, screenColumns, tab,
  words,
} from './sqlconsole_editor_fake';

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
    tab.context = { names: modelNames(model), dialect: 'mssql', labels: LABELS };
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
  test('a table is expected: the names that start as typed, A to Z, with the fields ace reads', () => {
    const { editor } = attach('select * from ord|');
    const found = rows(editor);
    expect(found.map(row => row.caption)).toEqual(['Order Details', 'order_items', 'dbo.OrderLog',
      'orders', 'v_order_summary']);
    expect(found[3]).toMatchObject({
      caption: 'orders',
      value: 'orders',
      meta: '訂單',
      message: 'table',
      skipFilter: true,
      exactMatch: 1,
      completerId: 'sqlConsoleTableNames',
    });
    expect(found[0].completer).toBe(editor.completers[0]);
    const scores = found.map(row => row.score);
    expect(scores).toEqual(scores.slice().sort((a, b) => b - a));
    expect(new Set(scores).size).toBe(scores.length);
  });

  test('the description is the display name, whole however long, and the kind is apart from it', () => {
    const long = model.entities.find(e => e.defKey === 'a_very_long_display').defName;
    const { editor } = attach('select * from a_very|');
    expect(rows(editor)[0]).toMatchObject({ meta: long, message: 'table' });
    const view = attach('select * from v_order|');
    expect(rows(view.editor)[0]).toMatchObject({ meta: '訂單彙總', message: 'view' });
    const bare = attach('select * from orderdet|');
    expect(rows(bare.editor)[0]).toMatchObject({ meta: '', message: 'table' });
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

  test('elsewhere at most 12 rows, where a table is expected at most 200, in the order of their numbers', () => {
    const many = { entities: Array.from({ length: 260 }, (v, i) => ({ id: `${i}`, defKey: `t_${i}` })) };
    tab.context = { names: modelNames(many), dialect: 'mssql', labels: LABELS };
    const table = makeEditor('select * from t|', []);
    attachTableNames(table, read);
    expect(rows(table)).toHaveLength(200);
    expect(rows(table).slice(0, 4).map(row => row.caption)).toEqual(['t_0', 't_1', 't_2', 't_3']);
    expect(rows(table)[11].caption).toBe('t_11');
    const other = makeEditor('select t|', []);
    attachTableNames(other, read);
    expect(rows(other)).toHaveLength(12);
  });

  test('nothing is typed after FROM: every name, alphabetically; elsewhere nothing', () => {
    const { editor } = attach('select * from |');
    expect(rows(editor).map(row => row.caption).slice(0, 3)).toEqual(['a_very_long_display',
      'dbo.Customers', 'Order Details']);
    expect(rows(attach('select |').editor)).toEqual([]);
  });

  test('after a schema, where a table is expected, its names and those without a schema are listed, whole', () => {
    const listed = text => rows(attach(text).editor).map(row => row.caption);
    const schemaOf = name => (name.includes('.') ? name.split('.')[0] : '');
    const afterDbo = listed('select * from dbo.Or|');
    // a model mostly holds its tables without a schema: `dbo.Or` must find `orders`
    expect(afterDbo).toEqual(['Order Details', 'order_items', 'dbo.OrderLog', 'orders',
      'v_order_summary']);
    // `Customers` has an o and an r somewhere: not listed while names start with `Or`
    expect(afterDbo).not.toContain('dbo.Customers');
    expect(afterDbo.map(schemaOf).every(schema => schema === '' || schema === 'dbo')).toBe(true);
    expect(listed('select * from dbo.Orde|')).not.toContain('dbo.Customers');
    expect(listed('select * from dbo.|')).toEqual(expect.arrayContaining(['dbo.Customers', 'dbo.OrderLog', 'orders']));
    // a schema the model does not know still leaves the names without one
    expect(listed('select * from nope.Or|').map(schemaOf).every(schema => schema === '')).toBe(true);
    expect(listed('select * from nope.Or|')).toContain('orders');
  });

  test('elsewhere a qualifier may be an alias: only the names of that schema are listed', () => {
    const listed = text => rows(attach(text).editor).map(row => row.caption);
    expect(listed('select dbo.Or|')).toEqual(['dbo.OrderLog']);
    expect(listed('select o.Or|')).toEqual([]);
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
    tab.context = { get names() { throw new Error('boom'); }, dialect: 'mssql', labels: LABELS };
    expect(rows(editor)).toEqual([]);
    expect(gather(editor).map(item => item.value)).toEqual(['orders', 'amount', 'select', 'from',
      'order', 'group']);
  });

  test('a word of the text that a table row shows is listed once, ours', () => {
    const { editor } = attach('select * from t where ord|');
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

describe('the popup of the editor is as wide as its rows', () => {
  const popupOf = editor => editor.completer.getPopup();
  const columnsOf = row => screenColumns(row.caption) + screenColumns(row.meta)
    + screenColumns(row.message);

  test('a gather with rows of ours marks the popup and makes it as wide as its widest row', () => {
    const { editor } = attach('select * from ord|');
    const widest = Math.max(...rows(editor).map(columnsOf));
    expect(popupOf(editor).container.classList.contains('chiner-sqlconsole-names')).toBe(true);
    expect(popupOf(editor).container.style.width).toBe(`calc(${widest}ch + 64px)`);
  });

  test('a full-width character of the description takes two columns', () => {
    const { editor } = attach('select * from v_order_su|');
    gather(editor);
    // v_order_summary 15, 訂單彙總 8, view 4
    expect(popupOf(editor).container.style.width).toBe('calc(27ch + 64px)');
  });

  test('a gather with no row of ours leaves the width to ace', () => {
    const { editor } = attach('select * from ord|');
    gather(editor);
    expect(popupOf(editor).container.style.width).not.toBe('');
    Object.assign(editor.state, { text: '-- ord', cursor: 6 });
    gather(editor);
    expect(popupOf(editor).container.style.width).toBe('');
  });

  test('a width that changed makes ace place the popup again, the same width does not', () => {
    const { editor } = attach('select * from ord|');
    gather(editor);
    expect(popupOf(editor).anchorPos).toBeNull();
    const placed = { top: 40, left: 120 };
    popupOf(editor).anchorPos = placed;
    gather(editor);
    expect(popupOf(editor).anchorPos).toBe(placed);
  });

  test('an editor without the popup accessor, or without a completer, still gets its rows', () => {
    const { editor } = attach('select * from ord|');
    delete editor.completer.getPopup;
    expect(rows(editor).length).toBeGreaterThan(0);
    editor.completer = undefined;
    expect(rows(editor).length).toBeGreaterThan(0);
  });
});

describe('the order ace gives the rows, with a keyword among them', () => {
  test('where a table is expected and a name starts as typed, the popup lists tables and nothing else', () => {
    const { editor } = attach('select * from ord|');
    // no keyword `order`, no local word `amount`
    expect(aceList(editor)).toEqual(['Order Details', 'order_items', 'dbo.OrderLog', 'orders',
      'v_order_summary']);
    expect(aceList(attach('select * from |').editor)).not.toContain('select');
  });

  test('where no name starts as typed, the keywords stay below the tables: the word may be one', () => {
    // after FROM nothing starts with `sel`; user_selections holds it
    const { editor } = attach('select * from sel|');
    expect(aceList(editor)).toEqual(['user_selections', 'select']);
    // no table at all: the popup is ace's own
    expect(aceList(attach('drop table grou|').editor)).toEqual(['group']);
  });

  test('`sel` at the start of a line still offers `select` first, and no table that only holds it', () => {
    const { editor } = attach('sel|');
    const listed = aceList(editor);
    expect(listed[0]).toBe('select');
    expect(listed).not.toContain('user_selections');
    // a table that starts with what was typed is offered there, below the keyword
    expect(aceList(attach('ord|').editor).slice(0, 3)).toEqual(['order', 'Order Details',
      'order_items']);
  });

  test('after a word that is no table position `sel` still offers `select` first', () => {
    const { editor } = attach('select 1 from t where sel|');
    expect(aceList(editor)[0]).toBe('select');
  });

  test('the same list as ace would filter, by the word it filters by', () => {
    const { editor } = attach('select * from dbo.Or|');
    expect(aceList(editor).slice(0, 2)).toEqual(['Order Details', 'order_items']);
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
    tab.context = { ...tab.context, dialect: 'mysql' };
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

  test('while an input method composes nothing is asked, and the text it commits is asked for once', () => {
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
