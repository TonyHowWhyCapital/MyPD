/**
 * @jest-environment jsdom
 */
import { act, Simulate } from 'react-dom/test-utils';
import { Message, __editors as editors, openModal } from 'components';
import { Copy } from '../src/lib/event_tool';
import { readCatalogTablesDrag, readTableDrag } from '../src/lib/table_drag';
import { startRun } from '../src/lib/sqlconsole/run';
import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import { PASSWORD, mount, outcomeOf, press, runs, tab } from './sqlconsole_ui_fake';
import { fake } from './sqlconsole_catalog_mocks';
import {
  answerWith, caret, columns, dbl, harnessCatalog, loaded, orders, outline, rowOf, settle,
} from './sqlconsole_catalog_ui_fake';
import { contentsOf, failure, objectOf, table } from './sqlconsole_catalog_fixtures';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(),
  { virtual: true });
jest.mock('../src/lib/middle', () => require('./sqlconsole_components_fake').middleMock());
jest.mock('../src/lib/sqlconsole/run', () => ({ startRun: jest.fn() }));
jest.mock('../src/lib/listener', () => require('./sqlconsole_catalog_mocks').listenerMock());
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/components/splitter',
  () => require('./sqlconsole_components_fake').splitterMock());
jest.mock('../src/components/splitter/style/index.less', () => ({}));
jest.mock('../src/components/resultgrid',
  () => require('./sqlconsole_components_fake').gridMock());
jest.mock('../src/app/container/sqlconsole/style/index.less', () => ({}));
jest.mock('../src/app/container/sqlconsole/catalog/style/index.less', () => ({}));
jest.mock('../src/lib/sqlconsole/catalog/target',
  () => require('./sqlconsole_catalog_fixtures').targetMock());
jest.mock('react-window', () => require('./sqlconsole_catalog_mocks').reactWindowMock());
/* eslint-enable global-require */

harnessCatalog();

describe('working from the tree', () => {
  const menuItems = () => Array.from(tab.container.querySelectorAll('.fake-menu li'));
  const rightClick = row => act(() => {
    Simulate.contextMenu(row, { clientX: 30, clientY: 40 });
  });
  const choose = key => act(() => { menuItems().find(li => li.className === key).click(); });
  const opened = async (more, names) => {
    const ace = await loaded(more, names);
    act(() => ace.type('SELECT 99'));
    return ace;
  };
  const transfer = () => ({
    data: {},
    get types() { return Object.keys(this.data); },
    setData(type, value) { this.data[type] = value; },
    getData(type) { return this.data[type] || ''; },
  });

  test('a double click on a table runs its first rows as the tab\'s run, and the editor keeps its text', async () => {
    const ace = await opened();
    dbl(rowOf('orders'));
    expect(startRun).toHaveBeenCalledTimes(1);
    const { plan } = runs[0];
    expect(plan).toMatchObject({ scope: 'object', text: null, subject: orders.ref, maxRows: 1000 });
    expect(plan.units.map(u => u.sql)).toEqual(['SELECT * FROM orders']);
    expect(JSON.stringify(plan)).not.toContain(PASSWORD);
    expect(ace.getValue()).toBe('SELECT 99');
    expect(tab.container.querySelector('.btn').textContent).toBe('停止');
    act(() => { tab.container.querySelector('.btn').click(); });
    expect(runs[0].cancel).toHaveBeenCalledTimes(1);
  });

  test('Enter does the same on the selected row', async () => {
    await opened();
    act(() => { Simulate.click(rowOf('order_items')); });
    act(() => {
      Simulate.keyDown(tab.container.querySelector('.chiner-sqlconsole-catalog-tree'), { key: 'Enter' });
    });
    expect(runs[0].plan.units.map(u => u.sql)).toEqual(['SELECT * FROM order_items']);
  });

  test('is refused while a run goes on and while the question waits, with a word to say so', async () => {
    const ace = await opened();
    press(ace);
    dbl(rowOf('orders'));
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(Message.warring).toHaveBeenCalledWith({ title: '這個分頁正在執行查詢，請先停止它，或等它結束。' });
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[{ kind: 'count', count: 1 }]])));
    Message.warring.mockClear();
    act(() => ace.type('DROP TABLE t'));
    press(ace);
    dbl(rowOf('orders'));
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(Message.warring).toHaveBeenCalledTimes(1);
  });

  test('the menu of a table has an icon on every item, and its run greyed while a run goes on', async () => {
    const ace = await opened();
    rightClick(rowOf('orders'));
    expect(menuItems().map(li => li.textContent)).toEqual([
      'fa-table|檢視前幾列', 'fa-file-code-o|檢視定義', 'fa-i-cursor|插入名稱',
      'fa-pencil-square-o|插入 SELECT 陳述式', 'fa-pencil-square-o|插入 INSERT 陳述式',
      'fa-pencil-square-o|插入 UPDATE 陳述式', 'fa-pencil-square-o|插入 DELETE 陳述式',
      'fa-copy|複製名稱', 'fa-refresh|重新整理',
    ]);
    expect(menuItems().every(li => li.textContent.split('|')[0].length > 0)).toBe(true);
    expect(menuItems().map(li => li.style.opacity).join()).toBe(',,,,,,,,');
    press(ace);
    rightClick(rowOf('orders'));
    expect(menuItems().map(li => li.style.opacity).join()).toBe('0.45,,,,,,,,');
    choose('firstRows');
    expect(Message.warring).toHaveBeenCalledTimes(1);
    expect(startRun).toHaveBeenCalledTimes(1);
  });

  test('a row with nothing to do has no menu, and a group has Refresh', async () => {
    await opened();
    rightClick(rowOf('資料表'));
    expect(menuItems().map(li => li.className)).toEqual(['refresh']);
    caret(rowOf('orders'));
    rightClick(rowOf('欄位'));
    expect(menuItems()).toHaveLength(1);
  });

  test('insert name puts the name at the cursor as one step of its own, and the draft follows', async () => {
    const ace = await opened();
    ace.state.operations.length = 0;
    rightClick(rowOf('orders'));
    choose('insertName');
    expect(ace.state.operations).toEqual(['mark', 'start catalogInsert', 'end', 'mark']);
    expect(ace.getValue()).toBe('SELECT 99 orders');
    expect(editors[0].focus).toHaveBeenCalled();
  });

  test('a name is written as stored: a reserved word or a space is quoted', async () => {
    const ace = await opened({}, [table(null, 'order'), table(null, 'Order Items')]);
    act(() => ace.type('SELECT * FROM '));
    dbl(rowOf('order'));
    expect(startRun).toHaveBeenCalledTimes(1);
    expect(runs[0].plan.units[0].sql).toBe('SELECT * FROM `order`');
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[{ kind: 'count', count: 1 }]])));
    rightClick(rowOf('Order Items'));
    choose('insertName');
    expect(ace.getValue()).toBe('SELECT * FROM `Order Items`');
  });

  test('a column is inserted by a double click, and copied by the menu', async () => {
    const ace = await opened({ columns: new Map([[orders.id, columns]]) });
    caret(rowOf('orders'));
    dbl(rowOf('id'));
    expect(ace.getValue()).toBe('SELECT 99 id');
    rightClick(rowOf('note'));
    expect(menuItems().map(li => li.className)).toEqual(['insertName', 'copyName']);
    choose('copyName');
    expect(Copy).toHaveBeenCalledWith('note', '已複製');
  });

  test('copy writes the name as SQL does, and Ctrl+C copies the selected row', async () => {
    await opened();
    act(() => { Simulate.click(rowOf('orders')); });
    act(() => {
      Simulate.keyDown(tab.container.querySelector('.chiner-sqlconsole-catalog-tree'), {
        key: 'c', ctrlKey: true,
      });
    });
    expect(Copy).toHaveBeenCalledWith('orders', '已複製');
  });

  test('objects and columns are dragged with their name as stored, and nothing else is', async () => {
    await opened({ columns: new Map([[orders.id, columns]]) });
    caret(rowOf('orders'));
    const draggable = row => row.getAttribute('draggable');
    expect(draggable(rowOf('orders'))).toBe('true');
    expect(draggable(rowOf('id'))).toBe('true');
    expect(draggable(rowOf('資料表'))).toBe('false');
    expect(draggable(rowOf('欄位'))).toBe('false');
    const dataTransfer = transfer();
    act(() => { Simulate.dragStart(rowOf('order_items'), { dataTransfer }); });
    expect(dataTransfer.effectAllowed).toBe('copy');
    expect(readTableDrag(dataTransfer)).toEqual([{
      source: 'database', parts: ['order_items'], style: outline.style,
    }]);
  });

  describe('several rows at once', () => {
    const click = (row, how = {}) => act(() => { Simulate.click(row, how); });
    const picked = () => ['sales', '資料表', 'orders', 'order_items']
      .filter(label => rowOf(label).className.includes('selected'));
    const dragOf = (row) => {
      const dataTransfer = transfer();
      act(() => { Simulate.dragStart(row, { dataTransfer }); });
      return {
        names: readTableDrag(dataTransfer).map(n => n.parts.join('.')),
        tables: (readCatalogTablesDrag(dataTransfer)?.tables || []).map(t => t.name),
      };
    };

    test('Cmd or Ctrl adds a row and takes it away again, and a plain click picks one', async () => {
      await opened();
      click(rowOf('orders'));
      click(rowOf('order_items'), { metaKey: true });
      expect(picked()).toEqual(['orders', 'order_items']);
      click(rowOf('orders'), { ctrlKey: true });
      expect(picked()).toEqual(['order_items']);
      click(rowOf('orders'));
      expect(picked()).toEqual(['orders']);
    });

    test('Shift picks the rows between, and a drag carries the tables of them in the order shown', async () => {
      await opened();
      click(rowOf('order_items'));
      click(rowOf('sales'), { shiftKey: true });
      expect(picked()).toEqual(['sales', '資料表', 'orders', 'order_items']);
      expect(dragOf(rowOf('order_items'))).toEqual({
        names: ['orders', 'order_items'], tables: ['orders', 'order_items'],
      });
    });

    test('a row that is not picked is dragged alone, and the picked rows stay picked', async () => {
      await opened();
      click(rowOf('sales'));
      click(rowOf('orders'), { metaKey: true });
      expect(dragOf(rowOf('order_items'))).toEqual({ names: ['order_items'], tables: ['order_items'] });
      expect(picked()).toEqual(['sales', 'orders']);
    });

    test('the keys move one row, and Shift with them picks on', async () => {
      await opened();
      click(rowOf('orders'));
      const key = (name, how = {}) => act(() => {
        Simulate.keyDown(tab.container.querySelector('.chiner-sqlconsole-catalog-tree'), { key: name, ...how });
      });
      key('ArrowDown', { shiftKey: true });
      expect(picked()).toEqual(['orders', 'order_items']);
      key('ArrowUp');
      expect(picked()).toEqual(['orders']);
    });
  });

  test('refresh of a table reads its details again, of a group the whole catalog', async () => {
    await opened({ columns: new Map([[orders.id, columns]]) });
    rightClick(rowOf('orders'));
    choose('refreshObject');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    expect(fake.log.details[0].arg).toEqual([orders.ref]);
    rightClick(rowOf('資料表'));
    choose('refresh');
    await settle();
    expect(fake.log.outline).toHaveLength(2);
  });

  test('nothing is offered while the catalog is not read', async () => {
    mount();
    await settle();
    rightClick(rowOf('Main'));
    expect(menuItems()).toHaveLength(0);
  });
});

describe('definitions', () => {
  const routine = objectOf('procedure', null, 'close_month');
  const trigger = objectOf('trigger', null, 'trg_orders', '', { parent: 'orders' });
  const menuItems = () => Array.from(tab.container.querySelectorAll('.fake-menu li'));
  const withRoutines = async () => {
    mount();
    await settle();
    await answerWith(fake.log.outline, 0, {
      outline,
      contents: new Map([[schemaKey(null), contentsOf([
        ['table', [orders]], ['procedure', [routine]], ['trigger', [trigger]],
      ])]]),
    });
    openModal.mockClear();
  };

  test('a double click on a procedure or a trigger shows it in a dialog nothing can be typed in', async () => {
    await withRoutines();
    dbl(rowOf('預存程序'));
    dbl(rowOf('close_month'));
    expect(openModal).toHaveBeenCalledTimes(1);
    expect(openModal.mock.calls[0][1]).toMatchObject({ plain: true, title: 'close_month' });
    expect(fake.log.source.map(c => c.arg)).toEqual([routine.ref]);
    dbl(rowOf('觸發程序'));
    dbl(rowOf('trg_orders'));
    expect(openModal).toHaveBeenCalledTimes(2);
    // the lane reads one definition at a time
    await answerWith(fake.log.source, 0, {
      text: 'x', origin: 'database', truncated: false, length: 1,
    });
    expect(fake.log.source.map(c => c.arg)).toEqual([routine.ref, trigger.ref]);
  });

  test('a table\'s definition is in its menu, and the menu of a procedure has no first rows', async () => {
    await withRoutines();
    act(() => { Simulate.contextMenu(rowOf('orders'), { clientX: 5, clientY: 5 }); });
    expect(menuItems().map(li => li.className)).toEqual([
      'firstRows', 'showDefinition', 'insertName', 'statement.select', 'statement.insert',
      'statement.update', 'statement.delete', 'copyName', 'refreshObject']);
    act(() => { menuItems()[1].click(); });
    expect(fake.log.source.map(c => c.arg)).toEqual([orders.ref]);
    dbl(rowOf('預存程序'));
    act(() => { Simulate.contextMenu(rowOf('close_month'), { clientX: 5, clientY: 5 }); });
    expect(menuItems().map(li => li.className)).toEqual([
      'showSource', 'statement.call', 'insertName', 'copyName']);
  });
});

describe('statements from the tree', () => {
  const routine = objectOf('procedure', null, 'close_month');
  const menuItems = () => Array.from(tab.container.querySelectorAll('.fake-menu li'));
  const rightClick = row => act(() => { Simulate.contextMenu(row, { clientX: 5, clientY: 5 }); });
  const choose = key => act(() => { menuItems().find(li => li.className === key).click(); });
  const withColumns = { columns: new Map([[orders.id, columns]]) };
  const keyed = {
    kind: 'table',
    columns: [
      { name: 'id', type: 'int', nullable: false, key: 'primary', comment: '' },
      { name: 'note', type: 'varchar(40)', nullable: true, key: null, comment: '' },
    ],
    indexes: [],
    keys: [{ name: 'pk', type: 'primary', columns: ['id'], references: null }],
  };
  const ready = value => ({ status: 'ready', value });

  test('an INSERT or a SELECT is written from the columns the outline carried, at once, on its own line', async () => {
    const ace = await loaded(withColumns);
    act(() => ace.type('SELECT 99'));
    rightClick(rowOf('orders'));
    choose('statement.insert');
    await settle();
    expect(fake.log.details).toHaveLength(0);
    expect(ace.getValue()).toBe(
      'SELECT 99\nINSERT INTO orders (id, note)\nVALUES (<id int>, <note varchar(40)>);');
    expect(startRun).not.toHaveBeenCalled();
    expect(ace.state.operations).toContain('start catalogInsert');
    rightClick(rowOf('orders'));
    choose('statement.select');
    await settle();
    expect(ace.getValue()).toContain('SELECT id, note\nFROM orders;');
  });

  test('an UPDATE waits for the keys, and is written when they are there', async () => {
    const ace = await loaded(withColumns);
    act(() => ace.type(''));
    rightClick(rowOf('orders'));
    choose('statement.update');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    expect(ace.getValue()).toBe('');
    await answerWith(fake.log.details, 0, [ready(keyed)]);
    expect(ace.getValue()).toBe('UPDATE orders\nSET note = <note varchar(40)>\nWHERE id = <id int>;');
    rightClick(rowOf('orders'));
    choose('statement.delete');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    expect(ace.getValue()).toContain('\nDELETE FROM orders\nWHERE id = <id int>;');
  });

  test('a table whose outline carried no columns waits for them, for an INSERT too', async () => {
    const ace = await loaded();
    rightClick(rowOf('orders'));
    choose('statement.insert');
    await settle();
    expect(fake.log.details).toHaveLength(1);
    await answerWith(fake.log.details, 0, [ready(keyed)]);
    expect(ace.getValue()).toContain('INSERT INTO orders (id, note)');
  });

  test('a failure to read them says so and writes nothing', async () => {
    const ace = await loaded();
    act(() => ace.type('SELECT 1'));
    rightClick(rowOf('orders'));
    choose('statement.update');
    await settle();
    fake.log.details[0].reject(failure('IO', 'tool broke'));
    await settle();
    expect(Message.error).toHaveBeenCalledWith({ title: '讀取失敗：tool broke' });
    expect(ace.getValue()).toBe('SELECT 1');
  });

  test('a routine is called with placeholders for its parameters, and the OUT one is shown', async () => {
    const ace = mount();
    await settle();
    act(() => ace.type(''));
    await answerWith(fake.log.outline, 0, {
      outline,
      contents: new Map([[schemaKey(null), contentsOf([['procedure', [routine]]])]]),
    });
    dbl(rowOf('預存程序'));
    rightClick(rowOf('close_month'));
    expect(menuItems().map(li => li.className)).toEqual([
      'showSource', 'statement.call', 'insertName', 'copyName']);
    choose('statement.call');
    await settle();
    expect(fake.log.details[0].arg).toEqual([routine.ref]);
    await answerWith(fake.log.details, 0, [ready({
      kind: 'routine',
      params: [
        { name: 'p_from', type: 'date', mode: 'in' },
        { name: 'p_total', type: 'numeric', mode: 'out' },
      ],
      returns: 'none',
    })]);
    expect(ace.getValue()).toBe(
      'CALL close_month(<p_from date>, @p_total);\nSELECT @p_total AS p_total;');
    expect(startRun).not.toHaveBeenCalled();
  });

  test('a statement the user did not touch cannot run: it stops at its first placeholder', async () => {
    const ace = await loaded(withColumns);
    rightClick(rowOf('orders'));
    choose('statement.insert');
    await settle();
    expect(ace.getValue()).toContain('<id int>');
  });
});

