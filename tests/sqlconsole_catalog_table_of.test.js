import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import {
  acquire, resetCatalogs, setCalls,
} from '../src/lib/sqlconsole/catalog/store';
import { tableOf } from '../src/lib/sqlconsole/catalog/wait';
import {
  contentsOf, fakeCalls, flush, outlineOf, table, viewObject,
} from './sqlconsole_catalog_fixtures';

const shell = { projectFile: '', getDataSource: () => ({}), getConfig: () => ({}) };
const column = (name, key = null) => ({
  name, type: 'int', nullable: true, key, comment: '',
});
let fake;
let release;
let target;

const open = (dialect = 'postgresql') => {
  target = {
    key: `cat:${dialect}`, connKey: 'c1', database: '', dialect, title: { conn: 'w', database: '' },
  };
  release = acquire(target, '');
};
const answerOutline = (outline, schemas) => fake.log.outline[0].resolve({
  outline,
  contents: new Map(schemas.map(([name, contents]) => [schemaKey(name), contents])),
});
const readyDetails = columns => [{ status: 'ready', value: { kind: 'table', columns, indexes: [], keys: [] } }];
// the details call at `at`, once asked, answered with these columns
const answerDetails = async (at, columns) => {
  await flush();
  fake.log.details[at].resolve(readyDetails(columns));
};
const settled = (promise) => {
  const state = { done: false };
  promise.then((value) => {
    state.done = true;
    state.value = value;
  });
  return state;
};

beforeEach(() => {
  resetCatalogs();
  fake = fakeCalls();
  setCalls(fake.calls);
});
afterEach(() => {
  release();
  resetCatalogs();
});

describe('tableOf, in a catalog that was read', () => {
  const orders = table('public', 'orders');
  const mixed = table('public', 'Mixed');
  const items = [table('public', 'Dup'), table('public', 'DUP')];
  const outline = outlineOf({ dialect: 'postgresql', schemas: ['public', 'sales'] });
  const publicContents = contentsOf([['table', [orders, mixed, ...items]],
    ['view', [viewObject('public', 'v')]]],
  { columns: new Map([[orders.id, [column('id', 'primary'), column('note')]]]) });

  beforeEach(async () => {
    open();
    const first = tableOf(target.key, { parts: ['orders'] }, { shell });
    answerOutline(outline, [['public', publicContents]]);
    await answerDetails(0, [column('id', 'primary'), column('note')]);
    await first;
  });

  test('finds a name in the current schema by its exact text, with its columns and the outline', async () => {
    const got = await tableOf(target.key, { parts: ['orders'] }, { shell });
    expect(got.ref).toEqual(orders.ref);
    expect(got.columns.map(c => [c.name, c.key])).toEqual([['id', 'primary'], ['note', null]]);
    expect(got.outline.style.quote).toBe('"');
    expect(fake.log.details).toHaveLength(1);
  });

  test('finds a name that differs only by case when there is one such', async () => {
    const got = await tableOf(target.key, { parts: ['ORDERS'] }, { shell });
    expect(got.ref).toEqual(orders.ref);
    const mix = tableOf(target.key, { parts: ['mixed'] }, { shell });
    await answerDetails(1, []);
    expect((await mix).ref).toEqual(mixed.ref);
  });

  test('prefers the exact name, and gives up on two that differ only by case', async () => {
    const dup = tableOf(target.key, { parts: ['Dup'], quoted: [true] }, { shell });
    await flush();
    expect(fake.log.details).toHaveLength(2);
    fake.log.details[1].resolve(readyDetails([]));
    expect((await dup).ref.name).toBe('Dup');
    expect((await tableOf(target.key, { parts: ['dUP'] }, { shell })).failure.code).toBe('NOT_FOUND');
  });

  test('does not find a name that is no table or view', async () => {
    const got = await tableOf(target.key, { parts: ['nothing'] }, { shell });
    expect(got).toMatchObject({ failure: { code: 'NOT_FOUND', message: '' } });
    expect(got.outline).toBe(outline);
  });

  test('reaches a view', async () => {
    const waiting = tableOf(target.key, { parts: ['public', 'v'] }, { shell });
    await flush();
    fake.log.details[1].resolve([{ status: 'ready', value: { kind: 'view', columns: [column('x')] } }]);
    expect((await waiting).ref.kind).toBe('view');
  });

  test('asks for the contents of a named schema that is not loaded, and waits for them', async () => {
    const waiting = tableOf(target.key, { parts: ['sales', 'items'] }, { shell });
    const state = settled(waiting);
    await flush();
    expect(fake.log.outline).toHaveLength(2);
    expect(fake.log.outline[1].arg).toEqual(['sales']);
    expect(state.done).toBe(false);
    const stored = table('sales', 'items');
    fake.log.outline[1].resolve({
      outline,
      contents: new Map([[schemaKey('sales'), contentsOf([['table', [stored]]],
        { columns: new Map([[stored.id, [column('a')]]]) })]]),
    });
    await answerDetails(1, [column('a')]);
    const got = await waiting;
    expect(got.ref).toEqual(stored.ref);
    expect(got.columns).toEqual([column('a')]);
  });

  test('matches the schema without regard to case, and does not ask for one the outline lacks', async () => {
    const waiting = tableOf(target.key, { parts: ['SALES', 'items'] }, { shell });
    await flush();
    expect(fake.log.outline[1].arg).toEqual(['sales']);
    fake.log.outline[1].resolve({ outline, contents: new Map([[schemaKey('sales'), contentsOf([['table', []]])]]) });
    expect((await waiting).failure.code).toBe('NOT_FOUND');
    const strange = await tableOf(target.key, { parts: ['nowhere', 'x'] }, { shell });
    expect(strange.failure.code).toBe('NOT_FOUND');
    expect(fake.log.outline).toHaveLength(2);
  });

  test('is NOT_FOUND, and asks once, when the schema comes back without its contents', async () => {
    const waiting = tableOf(target.key, { parts: ['sales', 'x'] }, { shell });
    await flush();
    fake.log.outline[1].resolve({ outline, contents: new Map() });
    expect((await waiting).failure.code).toBe('NOT_FOUND');
    expect(fake.log.outline).toHaveLength(2);
  });

  test('says the failure of a schema that could not be read', async () => {
    const waiting = tableOf(target.key, { parts: ['sales', 'x'] }, { shell });
    await flush();
    fake.log.outline[1].reject({ code: 'DB_DENIED', message: 'no' });
    expect((await waiting).failure).toEqual({ code: 'DB_DENIED', message: 'no' });
  });

  test('says the failure of a kind that could not be read when the name is not in the others', async () => {
    const waiting = tableOf(target.key, { parts: ['sales', 'x'] }, { shell });
    await flush();
    fake.log.outline[1].resolve({
      outline,
      contents: new Map([[schemaKey('sales'), contentsOf([['table', { failure: { code: 'BAD', message: 'm' } }],
        ['view', []]])]]),
    });
    expect((await waiting).failure).toEqual({ code: 'BAD', message: 'm' });
  });

  test('takes a ref as it is, and still gives the outline', async () => {
    const waiting = tableOf(target.key, { ref: orders.ref }, { shell });
    const got = await waiting;
    expect(got.ref).toBe(orders.ref);
    expect(got.outline).toBe(outline);
    expect(got.columns).toHaveLength(2);
  });

  test('a catalog dropped while it waits is GONE', async () => {
    const waiting = tableOf(target.key, { parts: ['sales', 'x'] }, { shell });
    await flush();
    release();
    resetCatalogs();
    expect((await waiting).failure.code).toBe('GONE');
    release = acquire(target, '');
  });
});

describe('tableOf, where there is no schema level', () => {
  test('takes [database, name] and compares the database without regard to case', async () => {
    open('mysql');
    const mysql = outlineOf({ dialect: 'mysql', schemas: null, database: 'Shop' });
    const stored = table(null, 'orders');
    const first = tableOf(target.key, { parts: ['shop', 'orders'] }, { shell });
    answerOutline(mysql, [[null, contentsOf([['table', [stored]]],
      { columns: new Map([[stored.id, [column('id')]]]) })]]);
    await answerDetails(0, [column('id')]);
    expect((await first).ref).toEqual(stored.ref);
    expect((await tableOf(target.key, { parts: ['other', 'orders'] }, { shell })).failure.code)
      .toBe('NOT_FOUND');
    expect((await tableOf(target.key, { parts: ['orders'] }, { shell })).ref).toEqual(stored.ref);
  });
});

describe('tableOf, with three parts', () => {
  test('takes [database, schema, name], an empty schema being the current one', async () => {
    open('mssql');
    const mssql = outlineOf({ dialect: 'mssql', schemas: ['dbo', 'hr'], database: 'shop' });
    const stored = table('dbo', 'orders');
    const first = tableOf(target.key, { parts: ['shop', '', 'orders'] }, { shell });
    answerOutline(mssql, [['dbo', contentsOf([['table', [stored]]],
      { columns: new Map([[stored.id, [column('id')]]]) })]]);
    await answerDetails(0, [column('id')]);
    expect((await first).ref).toEqual(stored.ref);
    expect((await tableOf(target.key, { parts: ['SHOP', 'dbo', 'orders'] }, { shell })).ref)
      .toEqual(stored.ref);
    expect((await tableOf(target.key, { parts: ['master', 'dbo', 'orders'] }, { shell })).failure.code)
      .toBe('NOT_FOUND');
  });
});

describe('tableOf, in a catalog never read', () => {
  test('asks for the outline, then waits for it', async () => {
    open();
    const stored = table('public', 'orders');
    const waiting = tableOf(target.key, { parts: ['orders'] }, { shell });
    const state = settled(waiting);
    await flush();
    expect(fake.log.outline).toHaveLength(1);
    expect(state.done).toBe(false);
    answerOutline(outlineOf(), [['public', contentsOf([['table', [stored]]],
      { columns: new Map([[stored.id, [column('id')]]]) })]]);
    await answerDetails(0, [column('id')]);
    expect((await waiting).ref).toEqual(stored.ref);
  });

  test('a failed outline is the answer, with no outline', async () => {
    open();
    const waiting = tableOf(target.key, { parts: ['orders'] }, { shell });
    await flush();
    fake.log.outline[0].reject({ code: 'CONNECT_FAILED', message: 'refused' });
    expect(await waiting).toEqual({ outline: null, failure: { code: 'CONNECT_FAILED', message: 'refused' } });
  });

  test('a catalog that does not exist is GONE', async () => {
    const got = await tableOf('cat:nobody', { parts: ['x'] }, { shell });
    expect(got.failure.code).toBe('GONE');
    release = () => {};
  });
});

describe('tableOf, for a statement to be written from it', () => {
  const detailsAnswer = columns => [{ status: 'ready', value: { kind: 'table', columns, indexes: [], keys: [] } }];

  test('asks for the details even when the outline carried columns, and gives theirs', async () => {
    open();
    const stored = table('public', 'orders');
    const waiting = tableOf(target.key, { parts: ['orders'], quoted: [false] }, { shell });
    answerOutline(outlineOf(), [['public', contentsOf([['table', [stored]]],
      { columns: new Map([[stored.id, [column('id', 'primary')]]]) })]]);
    await flush();
    expect(fake.log.details).toHaveLength(1);
    const computed = { ...column('g'), computed: true };
    fake.log.details[0].resolve(detailsAnswer([column('id', 'primary'), computed]));
    expect((await waiting).columns).toEqual([column('id', 'primary'), computed]);
  });

  describe('m3: a bare name is folded the way the database folds it', () => {
    const found = async (dialect, names, parts, quoted, schemas = ['public']) => {
      open(dialect);
      const objects = names.map(name => table(schemas[0], name));
      const waiting = tableOf(target.key, { parts, quoted }, { shell });
      answerOutline(outlineOf({ dialect, schemas }), [[schemas[0], contentsOf([['table', objects]])]]);
      await flush();
      if (fake.log.details.length > 0) {
        fake.log.details[0].resolve(detailsAnswer([column('id')]));
      }
      const got = await waiting;
      return got.ref ? got.ref.name : got.failure.code;
    };

    test('PostgreSQL: Orders bare is orders, quoted is "Orders"', async () => {
      expect(await found('postgresql', ['Orders', 'orders'], ['Orders'], [false])).toBe('orders');
    });

    test('PostgreSQL: a quoted part is matched as written', async () => {
      expect(await found('postgresql', ['Orders', 'orders'], ['Orders'], [true])).toBe('Orders');
    });

    test('PostgreSQL: a folded name that is not there falls back to the only one by case', async () => {
      expect(await found('postgresql', ['Orders'], ['ORDERS'], [false])).toBe('Orders');
    });

    test('Oracle folds a bare name to upper case', async () => {
      expect(await found('oracle', ['ORDERS', 'orders'], ['orders'], [false], ['HR'])).toBe('ORDERS');
    });

    test('a bare schema is folded too', async () => {
      open('postgresql');
      const stored = table('sales', 'orders');
      const waiting = tableOf(target.key, { parts: ['Sales', 'orders'], quoted: [false, false] }, { shell });
      answerOutline(outlineOf({ dialect: 'postgresql', schemas: ['public', 'Sales', 'sales'] }),
        [['sales', contentsOf([['table', [stored]]])]]);
      await flush();
      fake.log.details[0].resolve(detailsAnswer([column('id')]));
      expect((await waiting).ref).toEqual(stored.ref);
    });
  });
});
