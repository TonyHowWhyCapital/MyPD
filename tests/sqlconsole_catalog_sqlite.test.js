import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { readCatalog } from '../src/lib/testdata/db';
import { detailsCall, outlineCall } from '../src/lib/sqlconsole/catalog/read';
import { objectId, schemaKey } from '../src/lib/sqlconsole/catalog/model';
import {
  cleanUp, filesUnder, hasJava, hasSqlite, shellOf, sqliteConn, targetOf, tmpDir, work,
} from './sqlconsole_catalog_live';

// The catalog mode of the real Java tool against a throwaway SQLite file: no server needed.
// Skipped when java, the jar or the sqlite3 command is not there.
const describeLive = hasJava && hasSqlite ? describe : describe.skip;
jest.setTimeout(120000);

const SQL = `
CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name VARCHAR(40) NOT NULL, note TEXT, price DECIMAL(10,2));
CREATE TABLE orders (order_id INTEGER PRIMARY KEY, customer_id INT NOT NULL REFERENCES customers (id), total DECIMAL(10,2));
CREATE INDEX orders_total_idx ON orders (total);
CREATE UNIQUE INDEX orders_cust_idx ON orders (customer_id, order_id);
CREATE TABLE "a.b" (x INT, y INT, PRIMARY KEY (x, y));
CREATE TABLE "order" (id INT);
CREATE TABLE "100%_done" (id INT);
CREATE TABLE "1000_done" (zzz INT);
CREATE TABLE pairs (code TEXT PRIMARY KEY, a INT, b INT, FOREIGN KEY (a, b) REFERENCES "a.b" (x, y));
CREATE VIEW customer_names AS SELECT id, name FROM customers;
CREATE TRIGGER customers_ins AFTER INSERT ON customers BEGIN SELECT 1; END;
`;
const file = path.join(work, 'catalog.db');
const conn = sqliteConn(file);
const shell = shellOf(conn);

afterAll(cleanUp);

const objectsOf = (answer, kind) => {
  const contents = answer.contents.get(schemaKey(null));
  return contents.groups.find(g => g.kind === kind).state.objects;
};
const outline = async (more = {}) => {
  const body = await readCatalog({}, {}, conn, { op: 'outline', schemas: null, ...more }).promise;
  return body;
};
const columnNames = (body, name) => (body.cols.find(c => c[2] === name) || [])[3].map(c => c[0]);

describeLive('the catalog mode on SQLite', () => {
  beforeAll(() => {
    // jest-jasmine2 runs the hooks of a skipped describe too
    if (hasJava && hasSqlite) {
      execFileSync('sqlite3', [file, SQL]);
    }
  });

  it('a file that is not there is a failure and stays not there: the database is opened to read', async () => {
    const missing = path.join(work, 'typo.db');
    await expect(readCatalog({}, {}, sqliteConn(missing), { op: 'outline', schemas: null }).promise)
      .rejects.toMatchObject({ code: 'CONNECT_FAILED' });
    expect(fs.existsSync(missing)).toBe(false);
  });

  it('refuses a database the tree is held back on, whatever the operation', async () => {
    const asked = { refuse: ['oracle', 'sqlite'] };
    const ref = { kind: 'table', schema: null, name: 'customers', parent: null, specific: null };
    await expect(readCatalog({}, {}, conn, { op: 'outline', schemas: null, ...asked }).promise)
      .rejects.toMatchObject({ code: 'NOT_OFFERED' });
    await expect(readCatalog({}, {}, conn, { op: 'details', objects: [ref], ...asked }).promise)
      .rejects.toMatchObject({ code: 'NOT_OFFERED' });
    await expect(readCatalog({}, {}, conn, { op: 'source', object: ref, ...asked }).promise)
      .rejects.toMatchObject({ code: 'NOT_OFFERED' });
    // another database's name in the list refuses nothing
    const body = await outline({ refuse: ['oracle'] });
    expect(body.dialect).toBe('sqlite');
  });

  it('answers the frame of a database without schemas', async () => {
    const body = await outline();
    expect(body).toMatchObject({
      dialect: 'sqlite',
      database: '',
      currentSchema: null,
      style: { fold: 'none', quote: '"' },
      schemas: [{ name: null, current: true, listed: true }],
      failures: [],
      truncated: [],
    });
    expect(body.kinds).toEqual(['table', 'view', 'trigger']);
  });

  it('lists tables and views by name as stored, leaving out the tables SQLite keeps for itself', async () => {
    const body = await outline();
    const named = kind => body.objects.filter(o => o[1] === kind).map(o => o[2]).sort();
    expect(named('table')).toEqual(['100%_done', '1000_done', 'a.b', 'customers', 'order', 'orders', 'pairs']);
    expect(named('view')).toEqual(['customer_names']);
    expect(body.objects.map(o => o[2])).not.toContain('sqlite_sequence');
  });

  it('lists the triggers under the table they belong to', async () => {
    const body = await outline();
    expect(body.objects.filter(o => o[1] === 'trigger')).toEqual([[0, 'trigger', 'customers_ins', null, null, 'customers']]);
  });

  it('reads the columns with the outline: type as declared, the null mark and the primary key', async () => {
    const body = await outline();
    expect(body.columns).toEqual([{ schemaIndex: 0, status: 'ok' }]);
    expect(body.cols.find(c => c[2] === 'customers')[3]).toEqual([
      ['id', 'INTEGER', false, 'primary', null],
      ['name', 'VARCHAR(40)', false, null, null],
      ['note', 'TEXT', true, null, null],
      ['price', 'DECIMAL(10,2)', true, null, null],
    ]);
    expect(body.cols.find(c => c[2] === 'a.b')[3].map(c => c[3])).toEqual(['primary', 'primary']);
    expect(columnNames(body, 'customer_names')).toEqual(['id', 'name']);
  });

  it('says why the columns were left out, and leaves all of them out', async () => {
    const few = await outline({ columnsUpTo: 3 });
    expect(few.columns).toEqual([{ schemaIndex: 0, status: 'left_out', reason: 'TOO_MANY_OBJECTS' }]);
    expect(few.cols).toEqual([]);
    const narrow = await outline({ maxColumns: 5 });
    expect(narrow.columns).toEqual([{ schemaIndex: 0, status: 'left_out', reason: 'TOO_MANY_COLUMNS' }]);
    expect(narrow.cols).toEqual([]);
    const none = await outline({ columnsUpTo: 0 });
    expect(none.cols).toEqual([]);
    // no budget for columns at all is not a budget without limit
    const nothing = await outline({ maxColumns: 0 });
    expect(nothing.columns).toEqual([{ schemaIndex: 0, status: 'left_out', reason: 'TOO_MANY_COLUMNS' }]);
    expect(nothing.cols).toEqual([]);
  });

  it('cuts a group at the object budget and says so', async () => {
    const body = await outline({ maxObjects: 2 });
    expect(body.objects.filter(o => o[1] === 'table')).toHaveLength(2);
    expect(body.truncated).toEqual(expect.arrayContaining([[0, 'table']]));
    expect(body.failures).toEqual([]);
  });

  it('reads the same through DatabaseMetaData alone, as for a database it does not know', async () => {
    const generic = await outline({ as: 'generic' });
    const native = await outline();
    expect(generic).toMatchObject({ dialect: 'generic', kinds: ['table', 'view'] });
    const names = body => body.objects.map(o => `${o[1]} ${o[2]}`).sort();
    expect(names(generic)).toEqual(names(native).filter(n => /^(table|view) /.test(n)));
    expect(columnNames(generic, 'orders')).toEqual(['order_id', 'customer_id', 'total']);
    expect(generic.cols.find(c => c[2] === 'orders')[3][0]).toEqual(['order_id', 'INTEGER', true, 'primary', null]);
  });

  it('reads a view that SQLite can no longer resolve as a failure of the columns and keeps the objects', async () => {
    const broken = path.join(work, 'broken.db');
    execFileSync('sqlite3', [broken, 'CREATE TABLE gone (id INT); CREATE TABLE kept (id INT);'
      + ' CREATE VIEW dangling AS SELECT id FROM gone; DROP TABLE gone;']);
    const body = await readCatalog({}, {}, sqliteConn(broken), { op: 'outline', schemas: null }).promise;
    expect(body.objects.map(o => o[2]).sort()).toEqual(['dangling', 'kept']);
    expect(body.columns).toHaveLength(1);
    expect(body.columns[0]).toMatchObject({ schemaIndex: 0, status: 'left_out', reason: 'FAILED' });
    expect(body.columns[0].message).toMatch(/gone/);
    expect(body.cols).toEqual([]);
  });

  it('leaves nothing behind: an empty temp directory, no password in any file', async () => {
    await outline();
    expect(fs.readdirSync(tmpDir)).toEqual([]);
    expect(filesUnder(tmpDir).filter(t => t.includes('S3cret-pw-7719'))).toEqual([]);
  });

  it('changes nothing in the database', async () => {
    const before = fs.readFileSync(file);
    await outline();
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it('ends with CANCELLED when cancelled, and leaves nothing behind', async () => {
    const call = readCatalog({}, {}, conn, { op: 'outline', schemas: null });
    call.cancel();
    await expect(call.promise).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });

  it('fails the whole call with BAD_PARAMS for an operation it does not know', async () => {
    await expect(readCatalog({}, {}, conn, { op: 'drop' }).promise).rejects.toMatchObject({ code: 'BAD_PARAMS' });
  });

  describe('details', () => {
    const ref = (name, kind = 'table', schema = null) => ({
      kind, schema, name, parent: null, specific: null,
    });
    const details = async (refs, more = {}) => (await readCatalog({}, {}, conn, {
      op: 'details', objects: refs, ...more,
    }).promise).objects;
    const detailOf = async (name, more = {}) => (await details([ref(name)], more))[0].details;

    it('reads a table: columns with their marks, indexes and keys', async () => {
      const d = await detailOf('orders');
      expect(d.kind).toBe('table');
      expect(d.columns).toEqual([
        ['order_id', 'INTEGER', false, 'primary', null],
        ['customer_id', 'INT', false, 'foreign', null],
        ['total', 'DECIMAL(10,2)', true, null, null],
      ]);
      expect(d.indexes).toEqual(expect.arrayContaining([
        ['orders_total_idx', false, ['total']],
        ['orders_cust_idx', true, ['customer_id', 'order_id']],
      ]));
      expect(d.keys).toEqual([
        ['PRIMARY', 'primary', ['order_id'], null, null, []],
        ['', 'foreign', ['customer_id'], null, 'customers', ['id']],
      ]);
    });

    it('reads a composite foreign key as one key, columns in order', async () => {
      const d = await detailOf('pairs');
      expect(d.keys.filter(k => k[1] === 'foreign')).toEqual([['', 'foreign', ['a', 'b'], null, 'a.b', ['x', 'y']]]);
      expect(d.columns.map(c => c[3])).toEqual(['primary', 'foreign', 'foreign']);
      const ab = await detailOf('a.b');
      expect(ab.keys).toEqual([['PRIMARY', 'primary', ['x', 'y'], null, null, []]]);
    });

    it('reads a view as its columns', async () => {
      const [view] = await details([ref('customer_names', 'view')]);
      expect(view).toEqual({
        status: 'ok',
        details: {
          kind: 'view',
          columns: [['id', 'INTEGER', true, null, null], ['name', 'VARCHAR(40)', true, null, null]],
        },
      });
    });

    it('answers one object per ref in order, and one that is gone fails alone', async () => {
      const answers = await details([ref('orders'), ref('vanished'), ref('customer_names', 'view'), ref('pairs')]);
      expect(answers.map(a => a.status)).toEqual(['ok', 'failed', 'ok', 'ok']);
      expect(answers[1]).toMatchObject({ code: 'OBJECT_MISSING' });
    });

    it('does not read a table whose name holds a pattern character as a pattern', async () => {
      // `100%_done` as a LIKE pattern would find 1000_done as well
      const native = await detailOf('100%_done');
      const generic = await detailOf('100%_done', { as: 'generic' });
      expect(native.columns.map(c => c[0])).toEqual(['id']);
      expect(generic.columns.map(c => c[0])).toEqual(['id']);
    });

    it('reads the same through DatabaseMetaData alone', async () => {
      const native = await detailOf('pairs');
      const generic = await detailOf('pairs', { as: 'generic' });
      expect(generic.keys).toEqual(native.keys);
      expect(generic.columns.map(c => [c[0], c[3]])).toEqual(native.columns.map(c => [c[0], c[3]]));
    });

    it('fails an object that has no details to read, and takes 1 to 50 refs', async () => {
      const [seq] = await details([ref('s', 'sequence')]);
      expect(seq).toMatchObject({ status: 'failed', code: 'BAD_KIND' });
      await expect(readCatalog({}, {}, conn, { op: 'details', objects: [] }).promise)
        .rejects.toMatchObject({ code: 'BAD_PARAMS' });
      const many = Array.from({ length: 51 }, () => ref('orders'));
      await expect(readCatalog({}, {}, conn, { op: 'details', objects: many }).promise)
        .rejects.toMatchObject({ code: 'BAD_PARAMS' });
      expect(await details(Array.from({ length: 50 }, () => ref('orders')))).toHaveLength(50);
    });

    it('reaches the model through detailsCall: a load per ref', async () => {
      const target = targetOf(conn);
      const t = ref('pairs');
      const loads = await detailsCall(shell, target, [t, ref('vanished')]).promise;
      expect(loads[0].status).toBe('ready');
      expect(loads[0].value.keys[1].references.table).toEqual(
        { kind: 'table', schema: null, name: 'a.b', parent: null, specific: null },
      );
      expect(loads[1]).toMatchObject({ status: 'failed', failure: { code: 'OBJECT_MISSING' } });
    });

    it('leaves nothing behind', () => {
      expect(fs.readdirSync(tmpDir)).toEqual([]);
    });
  });

  describe('through outlineCall', () => {
    it('reads into the model: refs made of parts, ids, and columns by object id', async () => {
      const target = targetOf(conn);
      const answer = await outlineCall(shell, target, null).promise;
      expect(answer.outline).toMatchObject({ dialect: 'sqlite', currentSchema: null });
      const tables = objectsOf(answer, 'table');
      expect(tables.map(t => t.ref.name)).toEqual(['100%_done', '1000_done', 'a.b', 'customers', 'order', 'orders', 'pairs']);
      const ids = tables.map(t => t.id);
      expect(new Set(ids).size).toBe(ids.length);
      const customers = tables.find(t => t.ref.name === 'customers');
      expect(customers.id).toBe(objectId({ kind: 'table', schema: null, name: 'customers', parent: null, specific: null }));
      const columns = answer.contents.get(schemaKey(null)).columns;
      expect(columns.get(customers.id).map(c => [c.name, c.type, c.nullable, c.key]))
        .toEqual([['id', 'INTEGER', false, 'primary'], ['name', 'VARCHAR(40)', false, null],
          ['note', 'TEXT', true, null], ['price', 'DECIMAL(10,2)', true, null]]);
    });
  });
});
