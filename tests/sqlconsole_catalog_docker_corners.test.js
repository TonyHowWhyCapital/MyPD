import { readCatalog } from '../src/lib/testdata/db';
import {
  cleanUp, connOf, live, runStatements, withFixtures,
} from './sqlconsole_catalog_live';

// The corners of the catalog mode that a review found wrong, each against the database that has
// the corner. Runs only when MYPD_TD_PW holds the password of the throwaway containers and one
// is up. Everything it makes lives under the prefix mypdcat_r and is removed at the end.
const describeLive = live.length > 0 ? describe : describe.skip;
jest.setTimeout(600000);
afterAll(cleanUp);

const FIXTURES = {
  mssql: {
    up: [
      'CREATE SCHEMA mypdcat_r',
      'CREATE SCHEMA mypdcat_r2',
      'CREATE TYPE mypdcat_r.Phone FROM varchar(20)',
      'CREATE TABLE mypdcat_r.typed (ph mypdcat_r.Phone NOT NULL, nm sysname NULL, ts datetime2(3) NULL,'
        + ' tm time(0) NULL, dto datetimeoffset(2) NULL, plain datetime2 NULL, txt nvarchar(10) NULL)',
      'CREATE TABLE mypdcat_r2.memo (id int)',
    ],
    down: [
      'DROP TABLE IF EXISTS mypdcat_r2.memo',
      'DROP TABLE IF EXISTS mypdcat_r.typed_again',
      'DROP TABLE IF EXISTS mypdcat_r.typed',
      'DROP TYPE IF EXISTS mypdcat_r.Phone',
      'DROP SCHEMA IF EXISTS mypdcat_r2',
      'DROP SCHEMA IF EXISTS mypdcat_r',
    ],
  },
  mysql: {
    database: 'mypdcat_r',
    up: [
      'CREATE DATABASE mypdcat_r',
      'CREATE DATABASE mypdcat_r2',
      'CREATE TABLE mypdcat_r.uq_only (code varchar(10) NOT NULL, other int, UNIQUE KEY uq_code (code))',
      'CREATE TABLE mypdcat_r.with_pk (id int NOT NULL PRIMARY KEY, code varchar(10) NOT NULL,'
        + ' UNIQUE KEY uq2 (code))',
      'CREATE TABLE mypdcat_r2.parent (id int NOT NULL PRIMARY KEY)',
      'CREATE TABLE mypdcat_r.parent (id int NOT NULL PRIMARY KEY)',
      'CREATE TABLE mypdcat_r.child (pid int, lid int,'
        + ' CONSTRAINT fk_other FOREIGN KEY (pid) REFERENCES mypdcat_r2.parent (id),'
        + ' CONSTRAINT fk_local FOREIGN KEY (lid) REFERENCES mypdcat_r.parent (id))',
    ],
    down: ['DROP DATABASE IF EXISTS mypdcat_r', 'DROP DATABASE IF EXISTS mypdcat_r2'],
  },
  postgresql: {
    up: [
      'CREATE SCHEMA mypdcat_r',
      "CREATE FUNCTION mypdcat_r.stamp () RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'",
      'CREATE TABLE mypdcat_r.pt (id integer, d date, v text) PARTITION BY RANGE (d)',
      "CREATE TABLE mypdcat_r.pt_2025 PARTITION OF mypdcat_r.pt FOR VALUES FROM ('2025-01-01') TO ('2026-01-01')",
      "CREATE TABLE mypdcat_r.pt_2026 PARTITION OF mypdcat_r.pt FOR VALUES FROM ('2026-01-01') TO ('2027-01-01')",
      'CREATE TRIGGER pt_trg BEFORE INSERT ON mypdcat_r.pt FOR EACH ROW EXECUTE FUNCTION mypdcat_r.stamp()',
      'CREATE TABLE mypdcat_r.t_ok (a integer, b integer)',
      // two schemas that one LIKE pattern takes for each other: `_` stands for any one character
      'CREATE SCHEMA mypdcat_r_b',
      'CREATE SCHEMA mypdcat_rxb',
      'CREATE TABLE mypdcat_r_b.one (id integer)',
      'CREATE TABLE mypdcat_rxb.other_one (secret_col integer)',
    ],
    down: [
      'DROP SCHEMA IF EXISTS mypdcat_r CASCADE',
      'DROP SCHEMA IF EXISTS mypdcat_r_b CASCADE',
      'DROP SCHEMA IF EXISTS mypdcat_rxb CASCADE',
    ],
  },
};

const read = (conn, options) => readCatalog({}, {}, conn, options).promise;
const at = (body, schema) => body.schemas.findIndex(s => s.name === schema);
const colsOf = (body, schema, name) => (body.cols
  .find(c => c[0] === at(body, schema) && c[2] === name) || [])[3];
const refOf = (schema, name) => ({
  kind: 'table', schema, name, parent: null, specific: null,
});

describeLive('corners of the catalog mode', () => {
  // A dialect whose container is not up is one skipped test: jest fails a file that holds no
  // test at all, and the hooks of a skipped describe would still run.
  const each = (dialect, run) => (live.includes(dialect) ? describe(dialect, run)
    : it.skip(`${dialect}: its container is not up`, () => {}));

  each('mssql', () => {
    const conn = connOf('mssql');
    let installed;
    beforeAll(async () => {
      installed = await withFixtures('mssql', conn, FIXTURES.mssql);
      expect(installed.errors).toEqual([]);
    });
    afterAll(() => installed.remove());

    const TYPES = ['mypdcat_r.Phone', 'sysname', 'datetime2(3)', 'time(0)', 'datetimeoffset(2)',
      'datetime2(7)', 'nvarchar(10)'];

    it('writes a type as SQL Server takes it back: an alias type and sysname bare, a time with its scale', async () => {
      const body = await read(conn, { op: 'outline', schemas: ['mypdcat_r'] });
      expect(colsOf(body, 'mypdcat_r', 'typed').map(c => c[1])).toEqual(TYPES);
      const [answer] = (await read(conn, { op: 'details', objects: [refOf('mypdcat_r', 'typed')] })).objects;
      expect(answer.details.columns.map(c => c[1])).toEqual(TYPES);
    });

    it('assembles a CREATE TABLE that runs and makes the same columns', async () => {
      const source = await read(conn, { op: 'source', object: refOf('mypdcat_r', 'typed'), maxChars: 100000 });
      expect(source.origin).toBe('assembled');
      const again = source.text.replace('[mypdcat_r].[typed]', '[mypdcat_r].[typed_again]');
      expect(again).not.toBe(source.text);
      expect(await runStatements('mssql', conn, [again])).toEqual([]);
      const body = await read(conn, { op: 'outline', schemas: ['mypdcat_r'] });
      expect(colsOf(body, 'mypdcat_r', 'typed_again').map(c => [c[1], c[2]]))
        .toEqual(colsOf(body, 'mypdcat_r', 'typed').map(c => [c[1], c[2]]));
    });

    it('a budget that the objects use up exactly cuts nothing off: an empty kind is not cut', async () => {
      const body = await read(conn, { op: 'outline', schemas: ['mypdcat_r2'], maxObjects: 1 });
      expect(body.objects.filter(o => o[0] === at(body, 'mypdcat_r2')).map(o => o[2])).toEqual(['memo']);
      expect(body.truncated).toEqual([]);
    });
  });

  each('mysql', () => {
    const conn = connOf('mysql', { database: FIXTURES.mysql.database });
    let installed;
    beforeAll(async () => {
      installed = await withFixtures('mysql', connOf('mysql'), FIXTURES.mysql);
      expect(installed.errors).toEqual([]);
    });
    afterAll(() => installed.remove());

    it('marks a column as key only where the table has a primary key: a unique one is not it', async () => {
      const body = await read(conn, { op: 'outline', schemas: null });
      const keysOf = name => (body.cols.find(c => c[2] === name) || [])[3].map(c => [c[0], c[3]]);
      expect(keysOf('uq_only')).toEqual([['code', null], ['other', null]]);
      expect(keysOf('with_pk')).toEqual([['id', 'primary'], ['code', null]]);
      const [answer] = (await read(conn, { op: 'details', objects: [refOf(null, 'uq_only')] })).objects;
      expect(answer.details.columns.map(c => [c[0], c[3]])).toEqual([['code', null], ['other', null]]);
      expect(answer.details.keys).toEqual([]);
    });

    it('says which database a foreign key points into when it is another one', async () => {
      const [answer] = (await read(conn, { op: 'details', objects: [refOf(null, 'child')] })).objects;
      const keys = answer.details.keys.filter(k => k[1] === 'foreign').map(k => [k[0], k[3], k[4]]).sort();
      expect(keys).toEqual([['fk_local', null, 'parent'], ['fk_other', 'mypdcat_r2', 'parent']]);
    });
  });

  each('postgresql', () => {
    const conn = connOf('postgresql');
    let installed;
    beforeAll(async () => {
      installed = await withFixtures('postgresql', conn, FIXTURES.postgresql);
      expect(installed.errors).toEqual([]);
    });
    afterAll(() => installed.remove());

    it('lists the trigger of a partitioned table once, under the table the tree shows', async () => {
      const body = await read(conn, { op: 'outline', schemas: ['mypdcat_r'] });
      const triggers = body.objects.filter(o => o[0] === at(body, 'mypdcat_r') && o[1] === 'trigger');
      expect(triggers.map(o => [o[2], o[5]])).toEqual([['pt_trg', 'pt']]);
    });

    it('counts the columns of what it lists, and not those of the partitions', async () => {
      // pt has 3 columns and t_ok has 2: the two partitions hold 6 more
      const body = await read(conn, { op: 'outline', schemas: ['mypdcat_r'], maxColumns: 5 });
      expect(body.columns.find(c => c.schemaIndex === at(body, 'mypdcat_r')))
        .toEqual({ schemaIndex: at(body, 'mypdcat_r'), status: 'ok' });
      expect(body.cols.filter(c => c[0] === at(body, 'mypdcat_r')).map(c => c[2]).sort()).toEqual(['pt', 't_ok']);
    });

    it('through DatabaseMetaData alone, reads the schema asked for and not one its name is a pattern of', async () => {
      const body = await read(conn, { op: 'outline', as: 'generic', schemas: ['mypdcat_r_b'] });
      const mine = at(body, 'mypdcat_r_b');
      expect(body.objects.filter(o => o[0] === mine).map(o => o[2])).toEqual(['one']);
      expect(body.cols.filter(c => c[0] === mine).map(c => c[2])).toEqual(['one']);
      expect(JSON.stringify(body.cols)).not.toContain('secret_col');
    });
  });
});
