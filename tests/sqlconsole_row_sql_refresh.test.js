import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import {
  acquire, ask, resetCatalogs, setCalls,
} from '../src/lib/sqlconsole/catalog/store';
import { tableOfQuery } from '../src/lib/sqlconsole/result_table';
import { writeRows } from '../src/app/container/sqlconsole/rowSql';
import {
  contentsOf, fakeCalls, flush, outlineOf, table,
} from './sqlconsole_catalog_fixtures';

const shell = { projectFile: '', getDataSource: () => ({}), getConfig: () => ({}) };
const column = (name, key = null) => ({
  name, type: 'int', nullable: true, key, comment: '',
});
const PEOPLE = table('public', 'people');
const BIG = table('public', 'big10k');
const OWN = new Map([
  [PEOPLE.id, [column('id', 'primary'), column('name')]],
  [BIG.id, [column('id', 'primary'), column('name')]],
]);
const RESULT = [{ name: 'id', typeName: 'int4', jdbcType: 4 }, { name: 'name', typeName: 'text', jdbcType: 12 }];

let fake;
let release;
const outline = outlineOf({ dialect: 'postgresql', schemas: ['public'] });
// a fresh outline each time, as every read of the database gives
const answerWith = (tables, call = fake.log.outline[fake.log.outline.length - 1]) => {
  call.resolve({
    outline: { ...outline },
    contents: new Map([[schemaKey('public'), contentsOf([['table', tables]], { columns: OWN })]]),
  });
};
const KEY = 'cat:pg';
// settles every call the store makes as soon as it is made, the outline from `tables()` each time
const serve = async (promise, tables) => {
  let answered = 0;
  let detailed = 0;
  let done = false;
  promise.then(() => {
    done = true;
  });
  for (let round = 0; round < 50 && !done; round += 1) {
    // eslint-disable-next-line no-await-in-loop
    await flush();
    while (answered < fake.log.outline.length) {
      answerWith(tables(), fake.log.outline[answered]);
      answered += 1;
    }
    while (detailed < fake.log.details.length) {
      const call = fake.log.details[detailed];
      call.resolve(call.arg.map(ref => ({
        status: 'ready',
        value: {
          kind: 'table', columns: OWN.get([PEOPLE, BIG].find(t => t.ref.name === ref.name).id), indexes: [], keys: [],
        },
      })));
      detailed += 1;
    }
  }
  return promise;
};
const update = (name, key = KEY) => writeRows('update', {
  origin: { ...tableOfQuery(`SELECT * FROM ${name}`, 'postgresql'), ref: null },
  dialect: 'postgresql',
  columns: RESULT,
  rows: [[7, 'x']],
}, { key, shell });

beforeEach(() => {
  resetCatalogs();
  fake = fakeCalls();
  setCalls(fake.calls);
  release = acquire({
    key: KEY, connKey: 'c1', database: '', dialect: 'postgresql', title: { conn: 'w', database: '' },
  }, '');
});
afterEach(() => {
  release();
  resetCatalogs();
});

describe('U8: copy as SQL reads the catalog again for a table it does not hold', () => {
  test('a table made after the tree was read is found after one refresh, with its key', async () => {
    let tables = [PEOPLE];
    const first = update('people');
    await serve(first, () => tables);
    expect(fake.log.outline).toHaveLength(1);
    tables = [PEOPLE, BIG];
    const written = await serve(update('big10k'), () => tables);
    expect(fake.log.outline).toHaveLength(2);
    expect(written.failure).toBeNull();
    expect(written.text).toBe("UPDATE big10k SET name = 'x' WHERE id = 7;");
  });

  test('a name still missing after the refresh goes on with the failure, and is not refreshed for again', async () => {
    await serve(update('people'), () => [PEOPLE]);
    const written = await serve(update('temp_x'), () => [PEOPLE]);
    expect(fake.log.outline).toHaveLength(2);
    expect(written.failure.code).toBe('NOT_FOUND');
    expect(written.notes.unknown).toBe(true);
    const again = await serve(update('temp_x'), () => [PEOPLE]);
    expect(fake.log.outline).toHaveLength(2);
    expect(again.failure.code).toBe('NOT_FOUND');
  });

  test('a new outline from any refresh lets the missing name be looked for again', async () => {
    await serve(update('people'), () => [PEOPLE]);
    await serve(update('temp_x'), () => [PEOPLE]);
    expect(fake.log.outline).toHaveLength(2);
    ask(KEY, { type: 'refresh' }, shell);
    answerWith([PEOPLE]);
    await flush();
    expect(fake.log.outline).toHaveLength(3);
    await serve(update('temp_x'), () => [PEOPLE]);
    expect(fake.log.outline).toHaveLength(4);
  });

  test('a name found at once asks no refresh', async () => {
    await serve(update('people'), () => [PEOPLE]);
    await serve(update('people'), () => [PEOPLE]);
    expect(fake.log.outline).toHaveLength(1);
  });

  test('a run with no catalog key asks the catalog nothing', async () => {
    const written = await serve(update('big10k', null), () => [PEOPLE]);
    expect(fake.log.outline).toHaveLength(0);
    expect(written.notes.unknown).toBe(true);
    expect(written.failure).toBeNull();
  });
});
