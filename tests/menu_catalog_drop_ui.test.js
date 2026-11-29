/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import Menu from '../src/components/menu';
import { writeCatalogRowTables, writeTableDrag } from '../src/lib/table_drag';

jest.mock('react-virtualized-auto-sizer', () => ({ children }) => children({ height: 900, width: 300 }));
jest.mock('../src/components/menu/style/index.less', () => ({}));
jest.mock('../src/components/contextmenu', () => () => null);
jest.mock('../src/components/icon', () => () => null);
jest.mock('../src/components/tooltip', () => ({ children }) => children);
jest.mock('../src/components/formatmessage', () => ({ string: ({ id }) => id }));
jest.mock('../src/lib/datasource_util', () => ({
  allType: [
    { type: 'entity', name: 'entities', defKey: 'defKey' },
    { type: 'view', name: 'views', defKey: 'defKey' },
  ],
}));

const SEP = '%';
const row = (id, defKey, type) => ({ id, defKey, defName: `${defKey} name`, type });
const folder = (id, type, children, extra = {}) => ({
  id, defKey: id, type, defName: id, icon: 'fa', children, ...extra,
});
const tables = ['orders', 'items'].map((k, i) => row(`e${i}`, k, 'entity'));
const plain = [
  folder('entities', 'entities', tables),
  folder('views', 'views', [row('v0', 'v_sum', 'view')]),
  folder('logicEntities', 'logicEntities', [row('l0', 'logic_one', 'logicEntity')]),
];
// as main/index.js builds the subject-area tree: a group carries the id of its view group and
// its lists are named after the group's defKey
const group = (id, defKey, members) => folder(id, 'groups', [
  folder(`${defKey}${SEP}entities`, 'entities', members),
  folder(`${defKey}${SEP}views`, 'views', []),
], { defKey });
const grouped = [
  group('g1', 'sales', [tables[0]]),
  group('g2', 'stock', [tables[1], tables[0]]),
  group('__ungroup', 'none', []),
];

let box;
let props;
let drop;
const mount = (extra = {}) => {
  drop = jest.fn(() => true);
  props = {
    menus: plain,
    defaultExpands: ['entities', 'views', 'logicEntities', 'g1', 'g2', '__ungroup', `sales${SEP}entities`,
      `stock${SEP}entities`],
    dataSource: { entities: tables },
    dragTable: jest.fn(),
    update: jest.fn(),
    getName: m => m.defKey,
    groupType: 'modalAll',
    onCatalogTablesDrop: drop,
    ...extra,
  };
  box = document.createElement('div');
  document.body.appendChild(box);
  act(() => { ReactDOM.render(<Menu {...props}/>, box); });
};
afterEach(() => {
  box && ReactDOM.unmountComponentAtNode(box);
  box && box.remove();
  box = null;
});

const itemRows = () => Array.from(box.querySelectorAll('[draggable="true"]'))
  .filter(el => el.nodeName === 'DIV');
// a table or view row by its name; a heading by the start of its name, as its count follows
const rowOf = name => itemRows().find(el => el.getAttribute('title') === name)
  || Array.from(box.querySelectorAll('span[title]'))
    .find(el => el.getAttribute('title').startsWith(`${name}(`) || el.getAttribute('title') === name)
    ?.closest('div');
const rows = () => Array.from(box.querySelectorAll('[class*="fold-item-child-"]'));
const marked = () => rows().filter(el => /-child-drop(\s|$)/.test(el.className));

const transfer = (data = {}) => ({
  data: { ...data },
  dropEffect: 'none',
  get types() { return Object.keys(this.data); },
  setData(type, value) { this.data[type] = value; },
  getData(type) { return this.data[type] || ''; },
});
const catalogDrag = (name = 'Orders') => {
  const dt = transfer();
  writeCatalogRowTables(dt, [{ type: 'object', object: { ref: { kind: 'table', schema: 'sales', name } } }],
    { connKey: 'main_db', database: 'shop' });
  return dt;
};
const makeEvent = dataTransfer => ({ dataTransfer, preventDefault: jest.fn(), stopPropagation: jest.fn() });
const over = (el, dt) => {
  const e = makeEvent(dt);
  act(() => { Simulate.dragOver(el, e); });
  return e;
};
const dropOn = (el, dt) => {
  const e = makeEvent(dt);
  act(() => { Simulate.drop(el, e); });
  return e;
};

describe('a table of the database tree over the plain model tree', () => {
  test.each(['entities', 'orders'])('the %s row accepts it as a copy and is marked', (name) => {
    mount();
    const dt = catalogDrag();
    const e = over(rowOf(name), dt);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(dt.dropEffect).toBe('copy');
    expect(marked()).toEqual([rowOf(name)]);
  });

  test.each(['views', 'v_sum', 'logicEntities', 'logic_one'])('the %s row refuses it', (name) => {
    mount();
    const dt = catalogDrag();
    const e = over(rowOf(name), dt);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(dt.dropEffect).toBe('none');
    expect(marked()).toEqual([]);
  });

  test('the mark follows the drag and goes when it is over a row that refuses', () => {
    mount();
    const dt = catalogDrag();
    over(rowOf('orders'), dt);
    over(rowOf('items'), dt);
    expect(marked()).toEqual([rowOf('items')]);
    over(rowOf('v_sum'), dt);
    expect(marked()).toEqual([]);
  });

  test('the mark goes when the drag leaves the tree', () => {
    mount();
    over(rowOf('orders'), catalogDrag());
    act(() => { Simulate.dragLeave(box.firstChild, { relatedTarget: null }); });
    expect(marked()).toEqual([]);
  });

  test.each([['entities', null], ['orders', null]])('a drop on %s hands the tables over with no group', (name) => {
    mount();
    dropOn(rowOf(name), catalogDrag());
    expect(drop).toHaveBeenCalledWith({
      connKey: 'main_db', database: 'shop', tables: [{ schema: 'sales', name: 'Orders' }], group: null,
    });
    expect(marked()).toEqual([]);
  });

  test('a drop on a row that refuses hands nothing over', () => {
    mount();
    dropOn(rowOf('views'), catalogDrag());
    dropOn(rowOf('v_sum'), catalogDrag());
    expect(drop).not.toHaveBeenCalled();
  });

  test('without a handler no row takes it', () => {
    mount({ onCatalogTablesDrop: undefined });
    expect(over(rowOf('entities'), catalogDrag()).preventDefault).not.toHaveBeenCalled();
  });

  test('a drop that makes the table opens a 資料表 node that was shut', () => {
    mount({ defaultExpands: [] });
    expect(rowOf('orders')).toBeUndefined();
    dropOn(rowOf('entities'), catalogDrag());
    expect(rowOf('orders')).toBeDefined();
  });

  test('a drop that makes nothing leaves the node as it was', () => {
    mount({ defaultExpands: [] });
    drop.mockReturnValue(false);
    dropOn(rowOf('entities'), catalogDrag());
    expect(rowOf('orders')).toBeUndefined();
  });
});

describe('a table of the database tree over the subject-area tree', () => {
  beforeEach(() => mount({ menus: grouped, groupType: 'modalGroup' }));
  const groupRow = defKey => Array.from(box.querySelectorAll('span[title]'))
    .find(el => el.getAttribute('title') === defKey).closest('div');
  const listRow = (defKey, which = 0) => Array.from(box.querySelectorAll('span[title]'))
    .filter(el => el.getAttribute('title').startsWith(`${defKey}${SEP}entities(`))[which].closest('div');

  test.each([
    ['a group row', () => groupRow('sales'), 'g1'],
    ['the 資料表 node of a group', () => listRow('stock'), 'g2'],
    ['the group of tables in no group', () => groupRow('none'), null],
    ['the 資料表 node of the group of no group', () => listRow('none'), null],
  ])('%s takes it into its group', (label, find, expected) => {
    dropOn(find(), catalogDrag());
    expect(drop).toHaveBeenCalledWith(expect.objectContaining({ group: expected }));
  });

  test('a table row takes it into the group it sits in, and only that row is marked', () => {
    // 'orders' sits in two groups; the row of the second one is the one dragged over
    const second = itemRows().filter(el => el.getAttribute('title') === 'orders')[1];
    over(second, catalogDrag());
    expect(marked()).toEqual([second]);
    dropOn(second, catalogDrag());
    expect(drop).toHaveBeenCalledWith(expect.objectContaining({ group: 'g2' }));
  });

  test('a drop on a group that was shut opens it and its 資料表 node, one after the other', async () => {
    act(() => { ReactDOM.unmountComponentAtNode(box); });
    box.remove();
    mount({ menus: grouped, groupType: 'modalGroup', defaultExpands: [] });
    expect(itemRows()).toHaveLength(0);
    dropOn(groupRow('sales'), catalogDrag());
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(itemRows().map(el => el.getAttribute('title'))).toEqual(['orders']);
  });

  test('the views list of a group refuses it', () => {
    const views = Array.from(box.querySelectorAll('span[title]'))
      .find(el => el.getAttribute('title').startsWith(`sales${SEP}views(`)).closest('div');
    expect(over(views, catalogDrag()).preventDefault).not.toHaveBeenCalled();
  });
});

describe('what the tree did before', () => {
  test('a drag of table names, or of nothing known, is accepted by every row as it was', () => {
    mount();
    const names = transfer();
    writeTableDrag(names, ['Orders']);
    [names, transfer()].forEach((dt) => {
      expect(over(rowOf('v_sum'), dt).preventDefault).toHaveBeenCalled();
      expect(over(rowOf('entities'), dt).preventDefault).toHaveBeenCalled();
    });
    expect(marked()).toEqual([]);
  });

  test('a grip dragged to another row still puts the model in a new order', () => {
    mount();
    const grip = rowOf('orders').querySelector('span[draggable]');
    act(() => { Simulate.dragStart(grip, { ...makeEvent(transfer()) }); });
    act(() => { Simulate.dragOver(rowOf('items'), makeEvent(transfer())); });
    act(() => { Simulate.drop(rowOf('items'), makeEvent(transfer())); });
    expect(props.update).toHaveBeenCalledTimes(1);
    expect(drop).not.toHaveBeenCalled();
  });
});
