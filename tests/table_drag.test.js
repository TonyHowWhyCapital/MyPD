import {
  isTableDrag, MAX_NAMES, readTableDrag, TABLE_DRAG_TYPE, tableDragNames, writeTableDrag,
} from '../src/lib/table_drag';

const entity = (id, defKey) => ({ id, defKey, type: 'entity' });
const view = (id, defKey) => ({ id, defKey, type: 'view' });
const logic = (id, defKey) => ({ id, defKey, type: 'logicEntity' });
const folder = (id, type, children) => ({ id, defKey: id, type, children });
const pick = (...rows) => rows.map(row => ({ key: row.id, type: row.type }));

const a = entity('a', 'Orders');
const b = entity('b', 'dbo.Items');
const c = view('c', 'v_sum');
const d = logic('d', 'logic_one');
const e = entity('e', 'Users');
const flat = [folder('entities', 'entities', [a, b, e]), folder('logic', 'logicEntities', [d]),
  folder('views', 'views', [c])];

// a stand-in for the DataTransfer of a browser: types and data by type
const transfer = (data = {}) => ({
  data: { ...data },
  get types() { return Object.keys(this.data); },
  setData(type, value) { this.data[type] = value; },
  getData(type) { return this.data[type] || ''; },
});

describe('tableDragNames: what a drag of a row carries', () => {
  test('a row that is not selected carries its own name only', () => {
    expect(tableDragNames(flat, [], a)).toEqual(['Orders']);
    expect(tableDragNames(flat, pick(b, c), a)).toEqual(['Orders']);
  });

  test('a view carries its name', () => {
    expect(tableDragNames(flat, [], c)).toEqual(['v_sum']);
  });

  test('a row alone in the selection carries its own name', () => {
    expect(tableDragNames(flat, pick(a), a)).toEqual(['Orders']);
  });

  test('a row in a selection carries every selected table and view, in tree order', () => {
    expect(tableDragNames(flat, pick(c, e, a), e)).toEqual(['Orders', 'Users', 'v_sum']);
    expect(tableDragNames(flat, pick(b, a), b)).toEqual(['Orders', 'dbo.Items']);
  });

  test('a logic entity, a folder or a dictionary is never carried', () => {
    expect(tableDragNames(flat, [], d)).toEqual([]);
    expect(tableDragNames(flat, [], flat[0])).toEqual([]);
    expect(tableDragNames(flat, [], { id: 'x', type: 'dict', defKey: 'dict' })).toEqual([]);
    expect(tableDragNames(flat, pick(a, d), a)).toEqual(['Orders']);
    expect(tableDragNames(flat, pick(a, flat[0], e), a)).toEqual(['Orders', 'Users']);
  });

  test('a row without a name carries nothing', () => {
    expect(tableDragNames(flat, [], { id: 'z', type: 'entity' })).toEqual([]);
    expect(tableDragNames(flat, [], { id: 'z', type: 'entity', defKey: '  ' })).toEqual([]);
  });

  test('in group mode a table that sits in several groups is carried once', () => {
    const grouped = [
      { id: 'g1', type: 'groups', children: [folder('g1/entities', 'entities', [a, b])] },
      { id: 'g2', type: 'groups', children: [folder('g2/entities', 'entities', [b, e])] },
    ];
    expect(tableDragNames(grouped, pick(e, b, a), b)).toEqual(['Orders', 'dbo.Items', 'Users']);
  });

  test('the selected row that is missing from the tree still carries its name', () => {
    expect(tableDragNames([], pick(a), a)).toEqual(['Orders']);
  });

  test('a name is trimmed', () => {
    expect(tableDragNames([], [], entity('s', '  Spaced '))).toEqual(['Spaced']);
  });
});

describe('writing and reading a drag', () => {
  test('writes one type of its own, a copy, and no text/plain', () => {
    const dt = transfer();
    writeTableDrag(dt, ['a', 'b.c']);
    expect(dt.effectAllowed).toBe('copy');
    expect(Object.keys(dt.data)).toEqual([TABLE_DRAG_TYPE]);
    expect(dt.data['text/plain']).toBeUndefined();
  });

  test('what was written is read back, in order', () => {
    const dt = transfer();
    writeTableDrag(dt, ['Orders', 'dbo.Order Items', '訂單']);
    expect(readTableDrag(dt)).toEqual(['Orders', 'dbo.Order Items', '訂單']);
  });

  test('a selection too large to carry arrives as its first MAX_NAMES names, not as nothing', () => {
    const dt = transfer();
    const many = Array.from({ length: 5000 }, (v, i) => `a_table_with_a_rather_long_physical_name_${i}`);
    writeTableDrag(dt, many);
    expect(readTableDrag(dt)).toEqual(many.slice(0, MAX_NAMES));
  });

  test('isTableDrag reads the types only, as dragover can', () => {
    const dt = transfer();
    expect(isTableDrag(dt)).toBe(false);
    writeTableDrag(dt, ['a']);
    expect(isTableDrag(dt)).toBe(true);
    expect(isTableDrag({ types: [TABLE_DRAG_TYPE] })).toBe(true);
    expect(isTableDrag(transfer({ 'text/plain': 'a' }))).toBe(false);
    expect(isTableDrag({ types: ['Files'] })).toBe(false);
    expect(isTableDrag(null)).toBe(false);
    expect(isTableDrag(undefined)).toBe(false);
    expect(isTableDrag({})).toBe(false);
  });

  test.each([
    ['no data', {}],
    ['text that is no JSON', { [TABLE_DRAG_TYPE]: 'orders' }],
    ['null', { [TABLE_DRAG_TYPE]: 'null' }],
    ['a number', { [TABLE_DRAG_TYPE]: '5' }],
    ['no names', { [TABLE_DRAG_TYPE]: '{}' }],
    ['names that are no list', { [TABLE_DRAG_TYPE]: '{"names":"orders"}' }],
    ['a list of the wrong things', { [TABLE_DRAG_TYPE]: '{"names":[1,null,{},[],"",true,"  "]}' }],
    ['text/plain only', { 'text/plain': 'orders' }],
  ])('anything else is no names at all: %s', (title, data) => {
    expect(readTableDrag(transfer(data))).toEqual([]);
  });

  test('a drag whose data cannot be read gives no names', () => {
    expect(readTableDrag({ getData: () => { throw new Error('protected'); } })).toEqual([]);
    expect(readTableDrag({ getData: () => 5 })).toEqual([]);
  });

  test('the good entries of a list are kept, trimmed', () => {
    const dt = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: ['a', 5, ' b ', ''] }) });
    expect(readTableDrag(dt)).toEqual(['a', 'b']);
  });

  test('at most MAX_NAMES are read, and a name that is too long is left out', () => {
    const many = Array.from({ length: MAX_NAMES + 20 }, (v, i) => `t${i}`);
    const dt = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: many }) });
    expect(readTableDrag(dt)).toHaveLength(MAX_NAMES);
    expect(readTableDrag(dt)[0]).toBe('t0');
    const long = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: ['ok', 'x'.repeat(513)] }) });
    expect(readTableDrag(long)).toEqual(['ok']);
  });

  test('text of an absurd size is not parsed', () => {
    const huge = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: ['x'.repeat(400)], pad: 'y'.repeat(1e6) }) });
    expect(readTableDrag(huge)).toEqual([]);
  });
});
