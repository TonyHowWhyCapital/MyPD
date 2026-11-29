import {
  CATALOG_TABLES_TYPE, isCatalogTablesDrag, isTableDrag, MAX_NAMES, readCatalogTablesDrag,
  readTableDrag, TABLE_DRAG_TYPE, tableDragNames, writeCatalogDrag, writeCatalogRowTables,
  writeTableDrag,
} from '../src/lib/table_drag';

// what a name of the model tree is once read
const model = name => ({ source: 'model', name });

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
    expect(readTableDrag(dt)).toEqual(['Orders', 'dbo.Order Items', '訂單'].map(model));
  });

  test('a selection too large to carry arrives as its first MAX_NAMES names, not as nothing', () => {
    const dt = transfer();
    const many = Array.from({ length: 5000 }, (v, i) => `a_table_with_a_rather_long_physical_name_${i}`);
    writeTableDrag(dt, many);
    expect(readTableDrag(dt)).toEqual(many.slice(0, MAX_NAMES).map(model));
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
    expect(readTableDrag(dt)).toEqual([model('a'), model('b')]);
  });

  test('at most MAX_NAMES are read, and a name that is too long is left out', () => {
    const many = Array.from({ length: MAX_NAMES + 20 }, (v, i) => `t${i}`);
    const dt = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: many }) });
    expect(readTableDrag(dt)).toHaveLength(MAX_NAMES);
    expect(readTableDrag(dt)[0]).toEqual(model('t0'));
    const long = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: ['ok', 'x'.repeat(513)] }) });
    expect(readTableDrag(long)).toEqual([model('ok')]);
  });

  test('text of an absurd size is not parsed', () => {
    const huge = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: ['x'.repeat(400)], pad: 'y'.repeat(1e6) }) });
    expect(readTableDrag(huge)).toEqual([]);
  });
});

describe('a drag of names read from the database', () => {
  const pg = { dialect: 'postgresql', fold: 'lower', quote: '"' };
  const orders = { parts: ['sales', 'Orders'], style: pg };
  const written = (objects) => {
    const dt = transfer();
    writeCatalogDrag(dt, objects);
    return dt;
  };

  test('is a copy of one type, and its parts and style are read back whole', () => {
    const dt = written([orders, { parts: ['a.b'], style: { dialect: 'mssql', fold: 'none', quote: '[' } }]);
    expect(dt.effectAllowed).toBe('copy');
    expect(Object.keys(dt.data)).toEqual([TABLE_DRAG_TYPE]);
    expect(isTableDrag(dt)).toBe(true);
    expect(readTableDrag(dt)).toEqual([
      { source: 'database', ...orders },
      { source: 'database', parts: ['a.b'], style: { dialect: 'mssql', fold: 'none', quote: '[' } },
    ]);
  });

  test('a reader that knows no objects still gets a plain name for each', () => {
    const { names } = JSON.parse(written([orders]).data[TABLE_DRAG_TYPE]);
    expect(names).toEqual(['sales.Orders']);
  });

  test('an object that fails a check is left out, and its name does not stand in for it', () => {
    const bad = [
      { parts: [], style: pg },
      { parts: ['a', 'b', 'c', 'd'], style: pg },
      { parts: ['', 'b'], style: pg },
      { parts: ['x'.repeat(513)], style: pg },
      { parts: [5], style: pg },
      { parts: ['t'], style: { ...pg, dialect: 'db2' } },
      { parts: ['t'], style: { ...pg, fold: 'camel' } },
      { parts: ['t'], style: { ...pg, quote: "'" } },
      { parts: ['t'] },
      null,
    ];
    const payload = { names: ['sales.Orders'], objects: [...bad, orders] };
    const dt = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify(payload) });
    expect(readTableDrag(dt)).toEqual([{ source: 'database', ...orders }]);
    const none = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: ['x'], objects: bad }) });
    expect(readTableDrag(none)).toEqual([]);
  });

  test('objects that are no list are no objects: the names are read as the model\'s', () => {
    const dt = transfer({ [TABLE_DRAG_TYPE]: JSON.stringify({ names: ['Orders'], objects: 'x' }) });
    expect(readTableDrag(dt)).toEqual([model('Orders')]);
  });

  test('at most MAX_NAMES are written and read, and what cannot be carried is cut, not lost', () => {
    const many = Array.from({ length: MAX_NAMES + 50 }, (v, i) => ({ parts: ['s', `t${i}`], style: pg }));
    expect(readTableDrag(written(many))).toHaveLength(MAX_NAMES);
    const wide = Array.from({ length: MAX_NAMES }, (v, i) => ({
      parts: ['a'.repeat(400), 'b'.repeat(400), `${i}`.padEnd(400, 'c')], style: pg,
    }));
    const read = readTableDrag(written(wide));
    expect(read.length).toBeGreaterThan(100);
    expect(read.length).toBeLessThan(MAX_NAMES);
    expect(read[0].parts[2]).toBe('0'.padEnd(400, 'c'));
  });

  test('every character of a name survives the payload', () => {
    const odd = { parts: ['a"b', 'x]y\\', '\u0000\n訂單😀'], style: pg };
    expect(readTableDrag(written([odd]))).toEqual([{ source: 'database', ...odd }]);
  });
});

describe('a drag of tables of the database tree', () => {
  const target = { connKey: 'main_db', database: 'shop' };
  const object = kind => ({ type: 'object', object: { ref: { kind, schema: 'sales', name: 'Orders' } } });

  test('a row of a table carries the connection, the database and the table, beside the names', () => {
    const dt = transfer();
    expect(writeCatalogRowTables(dt, [object('table')], target)).toBe(true);
    expect(isCatalogTablesDrag(dt)).toBe(true);
    expect(readCatalogTablesDrag(dt)).toEqual({
      connKey: 'main_db', database: 'shop', tables: [{ schema: 'sales', name: 'Orders' }],
    });
  });

  test.each([
    ['a view', object('view')],
    ['a routine', object('routine')],
    ['a column', { type: 'column', owner: { kind: 'table', schema: 'sales', name: 'Orders' }, column: {} }],
    ['a schema', { type: 'schema', schema: 'sales' }],
  ])('%s carries no table', (label, node) => {
    const dt = transfer();
    expect(writeCatalogRowTables(dt, [node], target)).toBe(false);
    expect(isCatalogTablesDrag(dt)).toBe(false);
    expect(readCatalogTablesDrag(dt)).toBeNull();
  });

  test('of several rows, the tables in the order dragged, and the view among them is left out', () => {
    const dt = transfer();
    const named = (kind, name) => ({ type: 'object', object: { ref: { kind, schema: 'sales', name } } });
    expect(writeCatalogRowTables(dt,
      [named('table', 'Orders'), named('view', 'Totals'), named('table', 'Items')], target)).toBe(true);
    expect(readCatalogTablesDrag(dt).tables).toEqual([
      { schema: 'sales', name: 'Orders' }, { schema: 'sales', name: 'Items' }]);
  });

  test('a database without schemas gives a null schema, and the name is kept as it is', () => {
    const dt = transfer();
    const node = { type: 'object', object: { ref: { kind: 'table', schema: null, name: ' odd.name ' } } };
    writeCatalogRowTables(dt, [node], { connKey: 'main_db', database: '' });
    expect(readCatalogTablesDrag(dt).tables).toEqual([{ schema: null, name: ' odd.name ' }]);
  });

  test('the drag of names beside it is untouched', () => {
    const dt = transfer();
    writeCatalogDrag(dt, [{ parts: ['sales', 'Orders'], style: { dialect: 'postgresql', fold: 'lower', quote: '"' } }]);
    writeCatalogRowTables(dt, [object('table')], target);
    expect(isTableDrag(dt)).toBe(true);
    expect(readTableDrag(dt)).toHaveLength(1);
  });

  test.each([
    ['text that is no JSON', '{oops'],
    ['no connection', JSON.stringify({ database: '', tables: [{ schema: null, name: 'a' }] })],
    ['a connection that is no text', JSON.stringify({ connKey: 3, database: '', tables: [{ name: 'a' }] })],
    ['no list of tables', JSON.stringify({ connKey: 'c', database: '', tables: 'a' })],
    ['an empty list', JSON.stringify({ connKey: 'c', database: '', tables: [] })],
    ['only tables without a name', JSON.stringify({ connKey: 'c', database: '', tables: [{ schema: 's' }, null, { name: 4 }] })],
  ])('malformed data is no drag: %s', (label, text) => {
    expect(readCatalogTablesDrag(transfer({ [CATALOG_TABLES_TYPE]: text }))).toBeNull();
  });

  test('a table without a good name is left out and the others are kept', () => {
    const text = JSON.stringify({
      connKey: 'c', database: 'd', tables: [{ schema: 's', name: 'a' }, { schema: 's' }, { name: 'b' }],
    });
    expect(readCatalogTablesDrag(transfer({ [CATALOG_TABLES_TYPE]: text })).tables)
      .toEqual([{ schema: 's', name: 'a' }, { schema: null, name: 'b' }]);
  });

  test('a drag with no data of this type, or none at all, reads as nothing', () => {
    expect(readCatalogTablesDrag(transfer())).toBeNull();
    expect(readCatalogTablesDrag(null)).toBeNull();
    expect(isCatalogTablesDrag(null)).toBe(false);
  });
});
