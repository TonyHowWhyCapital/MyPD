/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import Menu from '../src/components/menu';
import { TABLE_DRAG_TYPE } from '../src/lib/table_drag';

jest.mock('react-virtualized-auto-sizer', () => ({ children }) => children({ height: 900, width: 300 }));
jest.mock('../src/components/menu/style/index.less', () => ({}));
jest.mock('../src/components/contextmenu', () => () => null);
jest.mock('../src/components/icon', () => () => null);
jest.mock('../src/components/tooltip', () => ({ children }) => children);
jest.mock('../src/components/formatmessage', () => ({ string: ({ id }) => id }));
// the real one reaches the whole `components` bundle; the tree only reads which list a type is in
jest.mock('../src/lib/datasource_util', () => ({
  allType: [
    { type: 'logicEntity', name: 'logicEntities', defKey: 'defKey' },
    { type: 'entity', name: 'entities', defKey: 'defKey' },
    { type: 'view', name: 'views', defKey: 'defKey' },
    { type: 'dict', name: 'dicts', defKey: 'defKey' },
  ],
}));

const row = (id, defKey, type) => ({ id, defKey, defName: `${defKey} name`, type });
const folder = (id, type, children) => ({
  id, defKey: id, type, defName: id, icon: 'fa', children,
});
const entities = ['orders', 'items', 'users'].map((k, i) => row(`e${i}`, k, 'entity'));
const menus = [
  folder('entities', 'entities', entities),
  folder('logicEntities', 'logicEntities', [row('l0', 'logic_one', 'logicEntity')]),
  folder('views', 'views', [row('v0', 'v_sum', 'view')]),
  folder('dicts', 'dicts', [row('d0', 'dict_one', 'dict')]),
];
const dataSource = { entities, views: [row('v0', 'v_sum', 'view')] };

let box;
let props;
const mount = (extra = {}) => {
  props = {
    menus,
    defaultExpands: ['entities', 'logicEntities', 'views', 'dicts'],
    dataSource,
    dragTable: jest.fn(),
    update: jest.fn(),
    getName: m => m.defKey,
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

const rowOf = name => Array.from(box.querySelectorAll('[draggable="true"]'))
  .find(el => el.nodeName === 'DIV' && el.getAttribute('title') === name);
const gripOf = name => rowOf(name).querySelector('span[draggable]');
// stopPropagation is counted and still stops: the grip sits inside the row it must not reach
const makeEvent = () => ({
  dataTransfer: { setData: jest.fn(), effectAllowed: 'none' },
  preventDefault: jest.fn(),
  stopPropagation: jest.fn(function stop() { Object.getPrototypeOf(this).stopPropagation.call(this); }),
});
const dragStart = (el) => {
  const e = makeEvent();
  act(() => { Simulate.dragStart(el, e); });
  return e;
};
const ctrlClick = name => act(() => { Simulate.click(rowOf(name), { ctrlKey: true }); });
const carried = e => e.dataTransfer.setData.mock.calls.map(([type, value]) => [type, JSON.parse(value)]);

describe('a drag of a row of the model tree while a query tab can take it', () => {
  test.each([['orders', 'entity'], ['v_sum', 'view']])('a %s row (%s) carries its name', (name) => {
    mount({ tableNameDrag: () => true });
    const e = dragStart(rowOf(name));
    expect(carried(e)).toEqual([[TABLE_DRAG_TYPE, { names: [name] }]]);
    expect(e.dataTransfer.effectAllowed).toBe('copy');
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(props.dragTable).not.toHaveBeenCalled();
  });

  test('never text/plain', () => {
    mount({ tableNameDrag: () => true });
    const e = dragStart(rowOf('orders'));
    expect(e.dataTransfer.setData.mock.calls.map(c => c[0])).not.toContain('text/plain');
    expect(e.dataTransfer.setData).toHaveBeenCalledTimes(1);
  });

  test('a logic entity, a dictionary and the grip carry no names', () => {
    mount({ tableNameDrag: () => true });
    const logic = dragStart(rowOf('logic_one'));
    expect(logic.dataTransfer.setData).not.toHaveBeenCalled();
    expect(logic.preventDefault).toHaveBeenCalled();
    const dict = dragStart(rowOf('dict_one'));
    expect(dict.dataTransfer.setData).not.toHaveBeenCalled();
    expect(dict.preventDefault).toHaveBeenCalled();
    const grip = dragStart(gripOf('orders'));
    expect(grip.dataTransfer.setData).not.toHaveBeenCalled();
    expect(grip.preventDefault).not.toHaveBeenCalled();
    expect(grip.stopPropagation).toHaveBeenCalled();
  });

  test('rows selected with it are carried in tree order', () => {
    mount({ tableNameDrag: () => true });
    ctrlClick('users');
    ctrlClick('orders');
    ctrlClick('v_sum');
    const e = dragStart(rowOf('users'));
    expect(carried(e)).toEqual([[TABLE_DRAG_TYPE, { names: ['orders', 'users', 'v_sum'] }]]);
  });

  test('a row outside the selection is carried alone', () => {
    mount({ tableNameDrag: () => true });
    ctrlClick('users');
    ctrlClick('orders');
    expect(carried(dragStart(rowOf('items')))).toEqual([[TABLE_DRAG_TYPE, { names: ['items'] }]]);
  });

  test('a logic entity or a dictionary in the selection is left out', () => {
    mount({ tableNameDrag: () => true });
    ctrlClick('orders');
    ctrlClick('logic_one');
    ctrlClick('dict_one');
    expect(carried(dragStart(rowOf('orders')))).toEqual([[TABLE_DRAG_TYPE, { names: ['orders'] }]]);
  });

  test('the answer is asked at each drag, not once', () => {
    let open = false;
    mount({ tableNameDrag: () => open });
    expect(dragStart(rowOf('orders')).dataTransfer.setData).not.toHaveBeenCalled();
    open = true;
    expect(dragStart(rowOf('orders')).dataTransfer.setData).toHaveBeenCalledTimes(1);
    open = false;
    expect(dragStart(rowOf('orders')).dataTransfer.setData).not.toHaveBeenCalled();
  });
});

describe.each([
  ['answers no', { tableNameDrag: () => false }],
  ['is not given', {}],
])('when tableNameDrag %s', (title, extra) => {
  test('a table row drags onto a diagram as it did: the native drag is stopped, the canvas asked', () => {
    mount(extra);
    const e = dragStart(rowOf('orders'));
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(props.dragTable).toHaveBeenCalledWith(expect.anything(), 'e0', 'entity');
    expect(e.dataTransfer.setData).not.toHaveBeenCalled();
  });

  test('a logic entity is asked of the canvas, a view and a dictionary only stop the drag', () => {
    mount(extra);
    dragStart(rowOf('logic_one'));
    expect(props.dragTable).toHaveBeenCalledWith(expect.anything(), 'l0', 'logicEntity');
    props.dragTable.mockClear();
    const view = dragStart(rowOf('v_sum'));
    const dict = dragStart(rowOf('dict_one'));
    expect(view.preventDefault).toHaveBeenCalledTimes(1);
    expect(dict.preventDefault).toHaveBeenCalledTimes(1);
    expect(props.dragTable).not.toHaveBeenCalled();
  });

  test('the grip starts a reorder with no data, as it did', () => {
    mount(extra);
    const e = dragStart(gripOf('orders'));
    expect(e.dataTransfer.setData).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalledTimes(1);
  });
});

describe('a drag that ends on a row of the tree', () => {
  const abandonedGripThenDrop = () => {
    dragStart(gripOf('orders'));
    return dragStart(rowOf('items'));
  };

  test('a name drag never reorders the model, whatever an abandoned grip drag left behind', () => {
    mount({ tableNameDrag: () => true });
    abandonedGripThenDrop();
    act(() => { Simulate.drop(rowOf('users'), makeEvent()); });
    expect(props.update).not.toHaveBeenCalled();
  });

  test('the grip itself still reorders, which is what the check above would otherwise hide', () => {
    mount({ tableNameDrag: () => true });
    dragStart(gripOf('orders'));
    act(() => { Simulate.drop(rowOf('users'), makeEvent()); });
    expect(props.update).toHaveBeenCalledTimes(1);
  });
});
