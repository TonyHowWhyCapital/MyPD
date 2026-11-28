import { readCatalog } from '../src/lib/testdata/db';
import {
  detailsCall, parseDetails, parseSource, sourceCall,
} from '../src/lib/sqlconsole/catalog/read';
import { NOT_OFFERED, SOURCE_LIMIT } from '../src/lib/sqlconsole/catalog/model';
import { catalogTarget } from '../src/lib/sqlconsole/catalog/target';

jest.mock('../src/lib/testdata/db', () => ({ readCatalog: jest.fn() }));

const ok = details => ({ status: 'ok', details });
const table = more => ok({
  kind: 'table',
  columns: [['id', 'integer', false, 'primary', 'the key'], ['customer_id', 'integer', false, 'foreign', null]],
  indexes: [['orders_pkey', true, ['id']], ['by_customer', false, ['customer_id', 'id']]],
  keys: [
    ['orders_pkey', 'primary', ['id'], null, null, []],
    ['orders_customer_fk', 'foreign', ['customer_id'], 'sales', 'customers', ['id']],
  ],
  ...more,
});

describe('parseDetails', () => {
  it('reads a table: columns with their marks, indexes, a primary and a foreign key', () => {
    const [load] = parseDetails({ objects: [table()] }, 1);
    expect(load.status).toBe('ready');
    expect(load.value).toEqual({
      kind: 'table',
      columns: [
        { name: 'id', type: 'integer', nullable: false, key: 'primary', comment: 'the key', computed: false },
        { name: 'customer_id', type: 'integer', nullable: false, key: 'foreign', comment: '', computed: false },
      ],
      indexes: [
        { name: 'orders_pkey', unique: true, columns: ['id'] },
        { name: 'by_customer', unique: false, columns: ['customer_id', 'id'] },
      ],
      keys: [
        { name: 'orders_pkey', type: 'primary', columns: ['id'], references: null },
        {
          name: 'orders_customer_fk',
          type: 'foreign',
          columns: ['customer_id'],
          references: {
            table: { kind: 'table', schema: 'sales', name: 'customers', parent: null, specific: null },
            columns: ['id'],
          },
        },
      ],
    });
  });

  it('reads the table a foreign key points at with no schema where the database has none', () => {
    const [load] = parseDetails({
      objects: [table({ keys: [['fk', 'foreign', ['a'], null, 'parents', ['id']]] })],
    }, 1);
    expect(load.value.keys[0].references.table).toEqual(
      { kind: 'table', schema: null, name: 'parents', parent: null, specific: null },
    );
  });

  it('reads a view and a routine', () => {
    const loads = parseDetails({
      objects: [
        ok({ kind: 'view', columns: [['n', 'bigint', true, null, null]] }),
        ok({
          kind: 'routine',
          params: [['@p_from', 'date', 'in'], [null, 'integer', 'out'], ['', 'text', 'inout']],
          returns: 'table',
        }),
      ],
    }, 2);
    expect(loads[0].value).toEqual({
      kind: 'view', columns: [{ name: 'n', type: 'bigint', nullable: true, key: null, comment: '', computed: false }],
    });
    expect(loads[1].value).toEqual({
      kind: 'routine',
      params: [
        { name: '@p_from', type: 'date', mode: 'in' },
        { name: null, type: 'integer', mode: 'out' },
        { name: null, type: 'text', mode: 'inout' },
      ],
      returns: 'table',
    });
  });

  it('gives one answer per ref in the order asked, a failure standing in its place', () => {
    const loads = parseDetails({
      objects: [
        ok({ kind: 'view', columns: [] }),
        { status: 'failed', code: 'OBJECT_MISSING', message: 'gone from jdbc:x://h/db' },
        ok({ kind: 'routine', params: [], returns: 'none' }),
      ],
    }, 3);
    expect(loads.map(l => l.status)).toEqual(['ready', 'failed', 'ready']);
    expect(loads[1].failure).toEqual({ code: 'OBJECT_MISSING', message: 'gone from <jdbc url>' });
  });

  it('fails the one object whose answer does not fit, and keeps the others', () => {
    const loads = parseDetails({
      objects: [ok({ kind: 'sequence' }), ok(null), { status: 'maybe' }, 'text', ok({ kind: 'view', columns: [] })],
    }, 5);
    expect(loads.map(l => l.status)).toEqual(['failed', 'failed', 'failed', 'failed', 'ready']);
    expect(loads.slice(0, 4).every(l => l.failure.code === 'BAD_ANSWER')).toBe(true);
  });

  it('leaves out what has no name or no sense: an index, a key, a column, a parameter mode', () => {
    const [load] = parseDetails({
      objects: [table({
        columns: [['', 'int', true, null, null], ['ok', 'int', true, null, null], 'x'],
        indexes: [['', true, ['a']], ['good', true, ['a', 5, 'b']], 7],
        keys: [['pk', 'unique', ['a'], null, null, []], ['pk2', 'primary', ['a'], null, null, []], 'x'],
      })],
    }, 1);
    expect(load.value.columns.map(c => c.name)).toEqual(['ok']);
    expect(load.value.indexes).toEqual([{ name: 'good', unique: true, columns: ['a', 'b'] }]);
    expect(load.value.keys.map(k => k.name)).toEqual(['pk2']);
    const [routine] = parseDetails({
      objects: [ok({ kind: 'routine', params: [['a', 'int', 'sideways']], returns: 'many' })],
    }, 1);
    expect(routine.value).toEqual({ kind: 'routine', params: [{ name: 'a', type: 'int', mode: 'in' }], returns: 'none' });
  });

  it.each([
    ['null', null, 1],
    ['a list', [], 1],
    ['no answers', { objects: [] }, 1],
    ['too few', { objects: [ok({ kind: 'view', columns: [] })] }, 2],
    ['too many', { objects: [ok({ kind: 'view', columns: [] }), ok({ kind: 'view', columns: [] })] }, 1],
  ])('throws BAD_ANSWER when the body is %s', (name, body, count) => {
    expect(() => parseDetails(body, count)).toThrow(expect.objectContaining({ code: 'BAD_ANSWER' }));
  });

  it('marks the columns the database computes, and none when the answer does not say', () => {
    const [load] = parseDetails({ objects: [table({ computed: ['customer_id'] })] }, 1);
    expect(load.value.columns.map(c => [c.name, c.computed])).toEqual([['id', false], ['customer_id', true]]);
    const [none] = parseDetails({ objects: [table()] }, 1);
    expect(none.value.columns.map(c => c.computed)).toEqual([false, false]);
  });

  it.each([['a text', 'g'], ['a list holding a number', ['g', 5]]])(
    'fails the table whose computed columns are %s', (name, computed) => {
      const [load] = parseDetails({ objects: [table({ computed })] }, 1);
      expect(load.failure.code).toBe('BAD_ANSWER');
    },
  );

  it('is frozen from the load to its columns', () => {
    const [load] = parseDetails({ objects: [table()] }, 1);
    expect(Object.isFrozen(load)).toBe(true);
    expect(Object.isFrozen(load.value)).toBe(true);
    expect(Object.isFrozen(load.value.columns[0])).toBe(true);
    expect(Object.isFrozen(load.value.keys[1].references.table)).toBe(true);
  });
});

describe('detailsCall', () => {
  const conn = { defKey: 'c', properties: { driver_class_name: 'x.Driver', url: 'jdbc:x://h/db', username: 'u' } };
  const dataSource = { dbConn: [conn] };
  const shell = { getDataSource: () => dataSource, getConfig: () => ({}), projectFile: '/p.json' };
  const target = catalogTarget(dataSource, conn, '', '/p.json');
  const ref = (name, more = {}) => ({
    kind: 'function', schema: 'public', name, parent: null, specific: 'integer, integer', ...more,
  });

  it('asks for the refs as parts and answers one load per ref', async () => {
    readCatalog.mockReset();
    readCatalog.mockReturnValue({
      promise: Promise.resolve({ objects: [ok({ kind: 'routine', params: [], returns: 'scalar' })] }),
      cancel: () => {},
    });
    const loads = await detailsCall(shell, target, [ref('add')]).promise;
    expect(loads).toHaveLength(1);
    expect(readCatalog.mock.calls[0][3]).toEqual({
      op: 'details',
      objects: [{ kind: 'function', schema: 'public', name: 'add', parent: null, specific: 'integer, integer' }],
      refuse: NOT_OFFERED,
    });
  });

  it('rejects with BAD_ANSWER when the tool answers a different number of objects', async () => {
    readCatalog.mockReset();
    readCatalog.mockReturnValue({ promise: Promise.resolve({ objects: [] }), cancel: () => {} });
    await expect(detailsCall(shell, target, [ref('a'), ref('b')]).promise)
      .rejects.toMatchObject({ code: 'BAD_ANSWER' });
  });
});

describe('parseSource', () => {
  const body = more => ({
    text: 'CREATE VIEW v AS SELECT 1', origin: 'database', truncated: false, length: 25, ...more,
  });

  it('reads a definition', () => {
    expect(parseSource(body())).toEqual({
      text: 'CREATE VIEW v AS SELECT 1', origin: 'database', truncated: false, length: 25,
    });
  });

  it('keeps what says it was assembled, and the cut Java made', () => {
    expect(parseSource(body({ origin: 'assembled' })).origin).toBe('assembled');
    expect(parseSource(body({ truncated: true, length: null }))).toMatchObject({ truncated: true, length: null });
  });

  it('cuts a text longer than the limit whatever Java said, and does not know its length then', () => {
    const a = parseSource(body({ text: 'x'.repeat(SOURCE_LIMIT + 5), length: SOURCE_LIMIT + 5 }));
    expect(a.text).toHaveLength(SOURCE_LIMIT);
    expect(a).toMatchObject({ truncated: true, length: null });
  });

  it('has no length that is not a number', () => {
    expect(parseSource(body({ length: 'many' })).length).toBeNull();
    expect(parseSource(body({ length: -1 })).length).toBeNull();
  });

  it('is frozen', () => {
    expect(Object.isFrozen(parseSource(body()))).toBe(true);
  });

  it.each([
    ['null', null],
    ['no text', { origin: 'database' }],
    ['an origin it does not know', { text: 'x', origin: 'guess' }],
    ['a text that is not text', { text: 5, origin: 'database' }],
  ])('throws BAD_ANSWER for %s', (name, value) => {
    expect(() => parseSource(value)).toThrow(expect.objectContaining({ code: 'BAD_ANSWER' }));
  });
});

describe('sourceCall', () => {
  const conn = { defKey: 'c', properties: { driver_class_name: 'x.Driver', url: 'jdbc:x://h/db', username: 'u' } };
  const dataSource = { dbConn: [conn] };
  const shell = { getDataSource: () => dataSource, getConfig: () => ({}), projectFile: '/p.json' };
  const target = catalogTarget(dataSource, conn, '', '/p.json');

  it('asks for one object, as parts, up to the limit, and answers a Source', async () => {
    readCatalog.mockReset();
    readCatalog.mockReturnValue({
      promise: Promise.resolve({ text: 'T', origin: 'assembled', truncated: false, length: 1 }),
      cancel: () => {},
    });
    const answer = await sourceCall(shell, target, {
      kind: 'trigger', schema: 'public', name: 'trg', parent: 'orders', specific: null,
    }).promise;
    expect(answer).toEqual({ text: 'T', origin: 'assembled', truncated: false, length: 1 });
    expect(readCatalog.mock.calls[0][3]).toEqual({
      op: 'source',
      object: {
        kind: 'trigger', schema: 'public', name: 'trg', parent: 'orders', specific: null,
      },
      maxChars: SOURCE_LIMIT,
      refuse: NOT_OFFERED,
    });
  });

  it('rejects with the failure the tool gave', async () => {
    readCatalog.mockReset();
    readCatalog.mockReturnValue({
      promise: Promise.reject(Object.assign(new Error('no text for this'), { code: 'NO_SOURCE' })),
      cancel: () => {},
    });
    await expect(sourceCall(shell, target, {
      kind: 'procedure', schema: 's', name: 'p', parent: null, specific: null,
    }).promise).rejects.toEqual({ code: 'NO_SOURCE', message: 'no text for this' });
  });
});
