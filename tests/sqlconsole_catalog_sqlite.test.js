import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { readCatalog } from '../src/lib/testdata/db';
import { outlineCall } from '../src/lib/sqlconsole/catalog/read';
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
CREATE VIEW customer_names AS SELECT id, name FROM customers;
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
    execFileSync('sqlite3', [file, SQL]);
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
    expect(body.kinds).toEqual(expect.arrayContaining(['table', 'view']));
  });

  it('lists tables and views by name as stored, leaving out the tables SQLite keeps for itself', async () => {
    const body = await outline();
    const named = kind => body.objects.filter(o => o[1] === kind).map(o => o[2]).sort();
    expect(named('table')).toEqual(['100%_done', 'a.b', 'customers', 'order', 'orders']);
    expect(named('view')).toEqual(['customer_names']);
    expect(body.objects.map(o => o[2])).not.toContain('sqlite_sequence');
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

  describe('through outlineCall', () => {
    it('reads into the model: refs made of parts, ids, and columns by object id', async () => {
      const target = targetOf(conn);
      const answer = await outlineCall(shell, target, null).promise;
      expect(answer.outline).toMatchObject({ dialect: 'sqlite', currentSchema: null });
      const tables = objectsOf(answer, 'table');
      expect(tables.map(t => t.ref.name)).toEqual(['100%_done', 'a.b', 'customers', 'order', 'orders']);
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
