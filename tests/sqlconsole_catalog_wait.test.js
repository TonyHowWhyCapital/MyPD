import { CANCELLED, objectId, schemaKey } from '../src/lib/sqlconsole/catalog/model';
import {
  acquire, ask, resetCatalogs, setCalls, view,
} from '../src/lib/sqlconsole/catalog/store';
import { detailsOf, outlineColumns } from '../src/lib/sqlconsole/catalog/wait';
import {
  contentsOf, fakeCalls, flush, outlineOf, table, viewObject,
} from './sqlconsole_catalog_fixtures';

const target = {
  key: 'cat:w', connKey: 'c1', database: '', dialect: 'postgresql', title: { conn: 'w', database: '' },
};
const shell = { projectFile: '', getDataSource: () => ({}), getConfig: () => ({}) };
const orders = table('public', 'orders');
const column = name => ({
  name, type: 'int', nullable: true, key: null, comment: '',
});
const outline = outlineOf({ dialect: 'postgresql', schemas: ['public'] });
let fake;
let release;

const loaded = async (more) => {
  ask(target.key, { type: 'outline' }, shell);
  fake.log.outline[0].resolve({
    outline,
    contents: new Map([[schemaKey('public'), contentsOf([
      ['table', [orders]], ['view', [viewObject('public', 'v')]]], more)]]),
  });
  await flush();
};
const tableDetails = columns => ({
  status: 'ready', value: { kind: 'table', columns, indexes: [], keys: [] },
});


beforeEach(() => {
  resetCatalogs();
  fake = fakeCalls();
  setCalls(fake.calls);
  release = acquire(target, '');
});
afterEach(() => {
  release();
  resetCatalogs();
});

describe('the columns the outline carried', () => {
  test('are found for a table or a view of a schema that is loaded, else null', async () => {
    await loaded({ columns: new Map([[orders.id, [column('id')]]]) });
    expect(outlineColumns(view(target.key), orders.ref)).toEqual([column('id')]);
    expect(outlineColumns(view(target.key), viewObject('public', 'v').ref)).toBeNull();
    expect(outlineColumns(view(target.key), table('sales', 'x').ref)).toBeNull();
  });

  test('are null when the outline carried none', async () => {
    await loaded();
    expect(outlineColumns(view(target.key), orders.ref)).toBeNull();
  });
});

describe('waiting for the details of an object', () => {
  test('columns only, and the outline has them: ready at once, nothing asked', async () => {
    await loaded({ columns: new Map([[orders.id, [column('id')]]]) });
    const got = await detailsOf(target.key, orders.ref, { shell, columnsOnly: true });
    expect(got).toEqual(tableDetails([column('id')]));
    expect(fake.log.details).toHaveLength(0);
  });

  test('a view of those is a view', async () => {
    const v = viewObject('public', 'v');
    await loaded({ columns: new Map([[v.id, [column('x')]]]) });
    const got = await detailsOf(target.key, v.ref, { shell, columnsOnly: true });
    expect(got.value).toEqual({ kind: 'view', columns: [column('x')] });
  });

  test('otherwise it asks, and waits for the answer', async () => {
    await loaded();
    const waiting = detailsOf(target.key, orders.ref, { shell, columnsOnly: true });
    expect(fake.log.details).toHaveLength(1);
    let settled = false;
    waiting.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);
    fake.log.details[0].resolve([tableDetails([column('a'), column('b')])]);
    expect(await waiting).toEqual(tableDetails([column('a'), column('b')]));
  });

  test('keys are not in the outline: a statement that needs them asks even when columns are there', async () => {
    await loaded({ columns: new Map([[orders.id, [column('id')]]]) });
    const waiting = detailsOf(target.key, orders.ref, { shell });
    expect(fake.log.details).toHaveLength(1);
    fake.log.details[0].resolve([tableDetails([column('id')])]);
    await waiting;
  });

  test('details already read are the answer, and are not read again', async () => {
    await loaded();
    const first = detailsOf(target.key, orders.ref, { shell });
    fake.log.details[0].resolve([tableDetails([column('id')])]);
    await first;
    const again = await detailsOf(target.key, orders.ref, { shell });
    expect(again).toEqual(tableDetails([column('id')]));
    expect(fake.log.details).toHaveLength(1);
  });

  test('a failure and a cancel are answers too, with their codes', async () => {
    await loaded();
    const failing = detailsOf(target.key, orders.ref, { shell });
    fake.log.details[0].reject({ code: 'IO', message: 'tool broke' });
    expect(await failing).toEqual({ status: 'failed', failure: { code: 'IO', message: 'tool broke' } });
    const other = table('public', 'other');
    const cancelled = detailsOf(target.key, other.ref, { shell });
    ask(target.key, { type: 'cancel', lane: 'details' }, shell);
    expect((await cancelled).failure.code).toBe(CANCELLED);
  });

  test('a catalog that is dropped while it waits is an answer too, and not a wait for ever', async () => {
    await loaded();
    const waiting = detailsOf(target.key, orders.ref, { shell });
    release();
    resetCatalogs();
    expect((await waiting).failure.code).toBe('GONE');
    release = acquire(target, '');
  });

  test('two waits for one object are one call', async () => {
    await loaded();
    const both = Promise.all([
      detailsOf(target.key, orders.ref, { shell }),
      detailsOf(target.key, orders.ref, { shell }),
    ]);
    expect(fake.log.details).toHaveLength(1);
    fake.log.details[0].resolve([tableDetails([column('id')])]);
    const [one, two] = await both;
    expect(one).toBe(two);
    expect(objectId(orders.ref)).toBe(orders.id);
  });
});
