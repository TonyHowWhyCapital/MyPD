import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { readCatalog } from '../src/lib/testdata/db';
import { sourceCall } from '../src/lib/sqlconsole/catalog/read';
import { SOURCE_LIMIT } from '../src/lib/sqlconsole/catalog/model';
import { FIXTURES } from './sqlconsole_catalog_live_fixtures';
import {
  cleanUp, connOf, hasJava, hasSqlite, live, runStatements, shellOf, sqliteConn, targetOf, tmpDir,
  withFixtures, work,
} from './sqlconsole_catalog_live';

// The definitions the catalog mode gives, against a SQLite file and the containers
jest.setTimeout(600000);
afterAll(cleanUp);

const source = (conn, object, more = {}) => readCatalog({}, {}, conn, {
  op: 'source', object, maxChars: SOURCE_LIMIT, ...more,
}).promise;
const ref = (kind, schema, name, more = {}) => ({
  kind, schema, name, parent: null, specific: null, ...more,
});

(hasJava && hasSqlite ? describe : describe.skip)('the source of an object on SQLite', () => {
  const file = path.join(work, 'source.db');
  const conn = sqliteConn(file);
  beforeAll(() => {
    // jest-jasmine2 runs the hooks of a skipped describe too
    if (hasJava && hasSqlite) {
      execFileSync('sqlite3', [file, 'CREATE TABLE "a.b" (x INT, y INT);\n'
        + 'CREATE TABLE orders (id INTEGER PRIMARY KEY, note TEXT);\n'
        + 'CREATE VIEW names AS SELECT id FROM orders;\n'
        + 'CREATE TRIGGER orders_ins AFTER INSERT ON orders BEGIN SELECT 1; END;']);
    }
  });

  it('is the statement as it was written, from the database', async () => {
    const t = await source(conn, ref('table', null, 'a.b'));
    expect(t).toEqual({
      text: 'CREATE TABLE "a.b" (x INT, y INT)', origin: 'database', truncated: false, length: 33,
    });
    expect((await source(conn, ref('view', null, 'names'))).text).toBe('CREATE VIEW names AS SELECT id FROM orders');
    expect((await source(conn, ref('trigger', null, 'orders_ins', { parent: 'orders' }))).text)
      .toBe('CREATE TRIGGER orders_ins AFTER INSERT ON orders BEGIN SELECT 1; END');
  });

  it('is cut at the limit and says so, without the whole length', async () => {
    const t = await source(conn, ref('table', null, 'orders'), { maxChars: 12 });
    expect(t).toEqual({ text: 'CREATE TABLE', origin: 'database', truncated: true, length: null });
  });

  it('fails what is not there, and what the database keeps no text for', async () => {
    await expect(source(conn, ref('table', null, 'vanished'))).rejects.toMatchObject({ code: 'OBJECT_MISSING' });
    await expect(source(conn, ref('sequence', null, 'q'))).rejects.toMatchObject({ code: 'NO_SOURCE' });
  });

  it('reads a table the database has no function for as an assembled text, through DatabaseMetaData alone', async () => {
    const t = await source(conn, ref('table', null, 'orders'), { as: 'generic' });
    expect(t.origin).toBe('assembled');
    expect(t.text).toMatch(/^-- assembled by MyPD/);
    expect(t.text).toContain('CREATE TABLE "orders" (');
    expect(t.text).toContain('"id" INTEGER');
    expect(t.text).toContain('PRIMARY KEY ("id")');
    expect(t.length).toBe(t.text.length);
  });

  it('reaches the model through sourceCall', async () => {
    const conn2 = conn;
    const answer = await sourceCall(shellOf(conn2), targetOf(conn2), ref('view', null, 'names')).promise;
    expect(answer).toMatchObject({ origin: 'database', truncated: false });
    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });
});

const describeLive = live.length > 0 ? describe : describe.skip;
const HOME = {
  mssql: 'mypdcat', postgresql: 'mypdcat', mysql: null, oracle: 'TDTEST',
};

describeLive('the source of an object on the containers', () => {
  live.forEach((dialect) => {
    describe(dialect, () => {
      const fixtures = FIXTURES[dialect];
      const home = HOME[dialect];
      const conn = dialect === 'mysql' ? connOf(dialect, { database: fixtures.database }) : connOf(dialect);
      const get = (kind, name, more = {}, extra = {}) => source(conn, ref(kind, home, name, more), extra);
      let installed;
      beforeAll(async () => {
        installed = await withFixtures(dialect, connOf(dialect), fixtures);
        expect(installed.errors).toEqual([]);
      });
      afterAll(() => installed.remove());

      it('is cut at the limit and says so', async () => {
        const name = dialect === 'oracle' ? 'MYPDCAT_CUSTOMER_NAMES' : 'customer_names';
        const whole = await get('view', name);
        const cut = await get('view', name, {}, { maxChars: 20 });
        expect(whole.truncated).toBe(false);
        expect(whole.length).toBe(whole.text.length);
        expect(cut).toMatchObject({ truncated: true, length: null });
        expect(cut.text).toHaveLength(20);
        expect(whole.text.startsWith(cut.text)).toBe(true);
      });

      it('fails what is not there with OBJECT_MISSING', async () => {
        const name = dialect === 'oracle' ? 'MYPDCAT_NOPE' : 'mypdcat_nope';
        await expect(get('view', name)).rejects.toMatchObject({ code: 'OBJECT_MISSING' });
      });

      it('leaves nothing behind', () => {
        expect(fs.readdirSync(tmpDir)).toEqual([]);
      });

      if (dialect === 'mssql') {
        it('reads modules from sys.sql_modules, a trigger by the schema of its table', async () => {
          expect((await get('view', 'customer_names')).text).toMatch(/CREATE VIEW mypdcat\.customer_names AS/);
          expect((await get('procedure', 'close_month')).text).toMatch(/CREATE PROCEDURE mypdcat\.close_month/);
          expect((await get('function', 'rows_of')).text).toMatch(/RETURNS TABLE/);
          const trigger = await get('trigger', 'customers_ins', { parent: 'customers' });
          expect(trigger).toMatchObject({ origin: 'database', truncated: false });
          expect(trigger.text).toMatch(/CREATE TRIGGER mypdcat\.customers_ins/);
        });

        it('assembles what SQL Server keeps no text for', async () => {
          expect(await get('sequence', 'free_seq')).toMatchObject({
            origin: 'assembled',
            text: expect.stringContaining('CREATE SEQUENCE [mypdcat].[free_seq] AS int START WITH 5 INCREMENT BY 2'),
          });
          expect((await get('synonym', 'cust_syn')).text)
            .toContain('CREATE SYNONYM [mypdcat].[cust_syn] FOR [mypdcat].[customers]');
          const table = await get('table', 'Orders');
          expect(table.origin).toBe('assembled');
          expect(table.text).toMatch(/^-- assembled by MyPD/);
          expect(table.text).toContain('CREATE TABLE [mypdcat].[Orders] (');
          expect(table.text).toContain('[order_id] int NOT NULL');
          expect(table.text).toContain('[total] decimal(10,2) NULL,');
          expect(table.text).toMatch(/PRIMARY KEY \(\[order_id\]\)/);
          expect(table.text).toMatch(/FOREIGN KEY \(\[customer_id\]\) REFERENCES \[mypdcat\]\.\[customers\] \(\[id\]\)/);
          expect(table.text).toContain('CREATE UNIQUE INDEX [orders_cust_idx] ON [mypdcat].[Orders] ([customer_id], [order_id]);');
          expect(table.text).toContain('CREATE INDEX [orders_total_idx] ON [mypdcat].[Orders] ([total]);');
          expect(table.text).not.toMatch(/INDEX \[PK__/);
        });

        it('says there is no text for a module that was created encrypted', async () => {
          await expect(get('procedure', 'hidden_proc')).rejects.toMatchObject({ code: 'NO_SOURCE' });
        });

        it('finds the right table of two schemas that share a name', async () => {
          const one = await get('table', 'memo');
          const two = await source(conn, ref('table', 'mypdcat_two', 'memo'));
          expect(one.text).toContain('[mypdcat].[memo]');
          expect(two.text).toContain('[mypdcat_two].[memo]');
        });
      }

      if (dialect === 'mysql') {
        it('is what SHOW CREATE gives, for a name with a dot and for a reserved word too', async () => {
          expect(await get('table', 'a.b')).toMatchObject({
            origin: 'database', text: expect.stringMatching(/^CREATE TABLE `a\.b` \(/),
          });
          expect((await get('table', 'order')).text).toMatch(/^CREATE TABLE `order` \(/);
          expect((await get('table', 'customers')).text).toContain("COMMENT 'full name'");
          expect((await get('view', 'customer_names')).text).toMatch(/VIEW `customer_names`/);
          expect((await get('procedure', 'close_month')).text).toMatch(/PROCEDURE `close_month`/);
          expect((await get('function', 'twin')).text).toMatch(/FUNCTION `twin`/);
          expect((await get('trigger', 'customers_ins')).text).toMatch(/TRIGGER `customers_ins`/);
        });

        it('does not let a name with a quote in it out of its quotes', async () => {
          await expect(get('table', 'x` WHERE 1=1; DROP TABLE customers; --')).rejects
            .toMatchObject({ code: expect.stringMatching(/OBJECT_MISSING|TABLE_MISSING/) });
          expect((await get('table', 'customers')).text).toMatch(/CREATE TABLE/);
        });
      }

      if (dialect === 'postgresql') {
        it('is what the server functions give, a view with its header', async () => {
          const view = await get('view', 'customer_names');
          expect(view.origin).toBe('database');
          expect(view.text).toMatch(/^CREATE OR REPLACE VIEW mypdcat\.customer_names AS\n/);
          expect((await get('view', 'customer_counts')).text).toMatch(/^CREATE MATERIALIZED VIEW mypdcat\.customer_counts AS/);
        });

        it('finds one of two overloads by its identity arguments', async () => {
          const ints = await get('function', 'add', { specific: 'a integer, b integer' });
          const nums = await get('function', 'add', { specific: 'a numeric, b numeric' });
          expect(ints.text).toMatch(/add\(a integer, b integer\)/);
          expect(nums.text).toMatch(/add\(a numeric, b numeric\)/);
          const named = await get('function', 'split_total', { specific: 'amount numeric, OUT whole integer, OUT frac numeric' });
          expect(named.text).toMatch(/FUNCTION mypdcat\.split_total/);
          const procedure = await get('procedure', 'close_month', { specific: 'IN p_from date, INOUT p_total numeric' });
          expect(procedure.text).toMatch(/CREATE OR REPLACE PROCEDURE mypdcat\.close_month/);
        });

        it('reads a definition of more than the limit as a stream, cut at the limit', async () => {
          const make = 'DO $do$ BEGIN EXECUTE \'CREATE FUNCTION mypdcat.big () RETURNS integer LANGUAGE sql'
            + " AS $f$SELECT 1 /* ' || repeat('x', 1300000) || ' */$f$'; END $do$";
          expect(await runStatements(dialect, connOf(dialect), [make])).toEqual([]);
          const big = await get('function', 'big', { specific: '' });
          expect(big.text).toHaveLength(SOURCE_LIMIT);
          expect(big).toMatchObject({ origin: 'database', truncated: true, length: null });
          expect(big.text.startsWith('CREATE OR REPLACE FUNCTION mypdcat.big()')).toBe(true);
        });

        it('reads a trigger by its table, and assembles a sequence and a table', async () => {
          expect((await get('trigger', 'customers_ins', { parent: 'customers' })).text)
            .toMatch(/CREATE TRIGGER customers_ins BEFORE INSERT ON mypdcat\.customers/);
          expect(await get('sequence', 'free_seq')).toMatchObject({
            origin: 'assembled',
            text: expect.stringContaining('CREATE SEQUENCE mypdcat.free_seq AS bigint START WITH 5 INCREMENT BY 2'),
          });
          const table = await get('table', 'Orders');
          expect(table.origin).toBe('assembled');
          expect(table.text).toContain('CREATE TABLE "mypdcat"."Orders" (');
          expect(table.text).toContain('"order_id" integer NOT NULL');
          expect(table.text).toContain('PRIMARY KEY ("order_id")');
          expect(table.text).toMatch(/FOREIGN KEY \("customer_id"\) REFERENCES "mypdcat"\."customers" \("id"\)/);
          expect(table.text).toContain('CREATE INDEX "orders_total_idx" ON "mypdcat"."Orders" ("total");');
          expect(table.text).not.toMatch(/INDEX "Orders_pkey"/);
          const dotted = await get('table', 'a.b');
          expect(dotted.text).toContain('CREATE TABLE "mypdcat"."a.b" (');
        });
      }

      if (dialect === 'oracle') {
        it('is what DBMS_METADATA gives, whitespace in front trimmed', async () => {
          const table = await get('table', 'MYPDCAT_CUSTOMERS');
          expect(table.origin).toBe('database');
          expect(table.text).toMatch(/^CREATE TABLE "TDTEST"\."MYPDCAT_CUSTOMERS"/);
          expect((await get('table', 'mypdcat.a.b')).text).toContain('"mypdcat.a.b"');
          expect((await get('view', 'MYPDCAT_CUSTOMER_NAMES')).text).toMatch(/CREATE (OR REPLACE )?(FORCE )?(EDITIONABLE )?VIEW/);
          expect((await get('view', 'MYPDCAT_MV')).text).toMatch(/CREATE MATERIALIZED VIEW/);
          expect((await get('procedure', 'MYPDCAT_CLOSE_MONTH')).text).toMatch(/PROCEDURE "TDTEST"\."MYPDCAT_CLOSE_MONTH"/);
          expect((await get('function', 'MYPDCAT_ADD_ONE')).text).toMatch(/FUNCTION "TDTEST"\."MYPDCAT_ADD_ONE"/);
          expect((await get('trigger', 'MYPDCAT_CUST_TRG')).text).toMatch(/TRIGGER "TDTEST"\."MYPDCAT_CUST_TRG"/);
          expect((await get('sequence', 'MYPDCAT_FREE_SEQ')).text).toMatch(/SEQUENCE/);
          expect((await get('synonym', 'MYPDCAT_SYN')).text).toMatch(/SYNONYM/);
        });
      }
    });
  });
});
