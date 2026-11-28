import { readCatalog } from '../src/lib/testdata/db';
import { FIXTURES } from './sqlconsole_catalog_fixtures';
import {
  PW, cleanUp, connOf, live, runStatements, tmpDir,
} from './sqlconsole_catalog_live';
import fs from 'fs';

// The catalog mode against the throwaway containers (see testdata_db_docker.test.js for how
// they are started). Runs only when MYPD_TD_PW holds their password and a container is up. Each
// dialect creates its objects under the prefix mypdcat and removes them at the end.
const describeLive = live.length > 0 ? describe : describe.skip;
jest.setTimeout(600000);
afterAll(cleanUp);

// where the fixtures live: the schema on those with schemas, null where there is none
const HOME = {
  mssql: 'mypdcat', postgresql: 'mypdcat', mysql: null, oracle: 'TDTEST',
};
const connFor = dialect => connOf(dialect, dialect === 'mysql' ? { database: FIXTURES.mysql.database } : {});
const outline = (dialect, more = {}) => readCatalog({}, {}, connFor(dialect), {
  op: 'outline', schemas: null, ...more,
}).promise;
const indexOfSchema = (body, name) => body.schemas.findIndex(s => s.name === name);
const objectsOf = (body, kind, schema = null) => {
  const wanted = schema === null ? 0 : indexOfSchema(body, schema);
  return body.objects.filter(o => o[0] === wanted && o[1] === kind);
};
const namesOf = (body, kind, schema, mine = /./) => objectsOf(body, kind, schema)
  .map(o => o[2]).filter(n => mine.test(n)).sort();
const colsOf = (body, kind, name, schema = null) => {
  const wanted = schema === null ? 0 : indexOfSchema(body, schema);
  return (body.cols.find(c => c[0] === wanted && c[1] === kind && c[2] === name) || [])[3];
};
const commentOf = (body, kind, name, schema) => (objectsOf(body, kind, schema).find(o => o[2] === name) || [])[4];

describeLive('the catalog mode on the containers', () => {
  live.forEach((dialect) => {
    describe(dialect, () => {
      const fixtures = FIXTURES[dialect];
      const home = HOME[dialect];
      const mine = dialect === 'oracle' ? /^mypdcat/i : /./;
      let body;

      beforeAll(async () => {
        await runStatements(dialect, connOf(dialect), fixtures.down);
        const errors = await runStatements(dialect, connOf(dialect), fixtures.up);
        expect(errors).toEqual([]);
        body = await outline(dialect);
      });
      afterAll(() => runStatements(dialect, connOf(dialect), fixtures.down));

      it('names the dialect, the database, the schema in use and how a name is written', () => {
        const wanted = {
          mssql: { database: 'tdtest', currentSchema: 'dbo', style: { fold: 'none', quote: '[' } },
          mysql: { database: 'mypdcat_m', currentSchema: null, style: { fold: 'none', quote: '`' } },
          postgresql: { database: 'tdtest', currentSchema: 'public', style: { fold: 'lower', quote: '"' } },
          oracle: { database: 'FREEPDB1', currentSchema: 'TDTEST', style: { fold: 'upper', quote: '"' } },
        }[dialect];
        expect(body).toMatchObject({ dialect, ...wanted });
        expect(body.kinds).toEqual(expect.arrayContaining(['table', 'view']));
        expect(body.failures).toEqual([]);
      });

      it('lists the schemas of the frame, the working one first or marked, and reads the eager ones', () => {
        const heads = body.schemas;
        expect(heads.filter(s => s.current)).toHaveLength(1);
        if (dialect === 'oracle') {
          // the connected user comes first and is the only one read with the first outline
          expect(heads[0]).toEqual({ name: 'TDTEST', current: true, listed: true });
          expect(heads.slice(1).every(s => !s.listed)).toBe(true);
        } else if (dialect === 'mysql') {
          expect(heads).toEqual([{ name: null, current: true, listed: true }]);
        } else {
          expect(heads.every(s => s.listed)).toBe(true);
          expect(heads.map(s => s.name)).toContain(home);
        }
      });

      it('lists tables and views as stored: a dot, a reserved word and a capital stay in the name', () => {
        const tables = {
          mssql: ['Orders', 'a.b', 'customers', 'memo', 'order'],
          mysql: ['Orders', 'a.b', 'customers', 'order'],
          postgresql: ['Orders', 'a.b', 'customers', 'order', 'parted'],
          oracle: ['MYPDCAT_CUSTOMERS', 'mypdcat.a.b', 'mypdcat_Orders'],
        }[dialect];
        expect(namesOf(body, 'table', home, mine)).toEqual([...tables].sort());
        const views = dialect === 'postgresql' ? ['customer_counts', 'customer_names']
          : dialect === 'oracle' ? ['MYPDCAT_CUSTOMER_NAMES', 'MYPDCAT_MV'] : ['customer_names'];
        expect(namesOf(body, 'view', home, mine)).toEqual(views);
      });

      it('reads the comment of a table, and of the right table when two schemas share a name', () => {
        const customers = dialect === 'oracle' ? 'MYPDCAT_CUSTOMERS' : 'customers';
        expect(commentOf(body, 'table', customers, home)).toBe('the customers');
        if (dialect === 'mssql') {
          expect(commentOf(body, 'table', 'memo', 'mypdcat')).toBe('memo one');
          expect(commentOf(body, 'table', 'memo', 'mypdcat_two')).toBe('memo two');
        }
      });

      it('reads the columns with the outline: type as the database writes it, nulls, key, comment', () => {
        const customers = dialect === 'oracle' ? 'MYPDCAT_CUSTOMERS' : 'customers';
        const upper = n => (dialect === 'oracle' ? n.toUpperCase() : n);
        const types = {
          mssql: ['int', 'nvarchar(40)', 'nvarchar(max)', 'decimal(10,2)', 'varchar(12)'],
          mysql: ['int', 'varchar(40)', 'text', 'decimal(10,2)', 'char(12)'],
          postgresql: ['integer', 'character varying(40)', 'text', 'numeric(10,2)', 'character(12)'],
          oracle: ['NUMBER(10)', 'VARCHAR2(40)', 'CLOB', 'NUMBER(10,2)', 'CHAR(12)'],
        }[dialect];
        const at = home === null ? 0 : indexOfSchema(body, home);
        expect(body.columns.find(c => c.schemaIndex === at)).toEqual({ schemaIndex: at, status: 'ok' });
        const cols = colsOf(body, 'table', customers, home);
        expect(cols.map(c => c[0])).toEqual(['id', 'name', 'note', 'price', 'code'].map(upper));
        expect(cols.map(c => c[1])).toEqual(types);
        expect(cols.map(c => c[2])).toEqual([false, false, true, true, true]);
        expect(cols.map(c => c[3])).toEqual(['primary', null, null, null, null]);
        expect(cols[1][4]).toBe('full name');
        const orders = colsOf(body, 'table', dialect === 'oracle' ? 'mypdcat_Orders' : 'Orders', home);
        expect(orders.map(c => c[3])).toEqual(['primary', null, null]);
        const composite = colsOf(body, 'table', dialect === 'oracle' ? 'mypdcat.a.b' : 'a.b', home);
        expect(composite.map(c => c[3])).toEqual(['primary', 'primary']);
        const view = colsOf(body, 'view', dialect === 'oracle' ? 'MYPDCAT_CUSTOMER_NAMES' : 'customer_names', home);
        expect(view.map(c => c[0])).toEqual(['id', 'name'].map(upper));
      });

      it('leaves out what is not an object of the user: partitions, the container of a materialized view', () => {
        const tables = namesOf(body, 'table', home, mine);
        expect(tables).not.toContain('parted_2024');
        expect(tables).not.toContain('MYPDCAT_MV');
        expect(tables.filter(n => /^BIN\$/.test(n))).toEqual([]);
      });

      it('says why the columns were left out, and leaves all of them out', async () => {
        const wanted = home === null ? 0 : indexOfSchema(body, home);
        const few = await outline(dialect, { columnsUpTo: 1, schemas: [home] });
        expect(few.columns.find(c => c.schemaIndex === wanted))
          .toEqual({ schemaIndex: wanted, status: 'left_out', reason: 'TOO_MANY_OBJECTS' });
        expect(few.cols.filter(c => c[0] === wanted)).toEqual([]);
        const narrow = await outline(dialect, { maxColumns: 3, schemas: [home] });
        expect(narrow.columns.find(c => c.schemaIndex === wanted))
          .toEqual({ schemaIndex: wanted, status: 'left_out', reason: 'TOO_MANY_COLUMNS' });
      });

      it('reads the named schemas only, with the same frame', async () => {
        const asked = await outline(dialect, { schemas: [home] });
        expect(asked.schemas.map(s => s.name)).toEqual(body.schemas.map(s => s.name));
        expect(asked.schemas.filter(s => s.listed).map(s => s.name)).toEqual([home]);
        expect(namesOf(asked, 'table', home, mine)).toEqual(namesOf(body, 'table', home, mine));
      });

      it('reads the same objects through DatabaseMetaData alone', async () => {
        const generic = await outline(dialect, { as: 'generic', schemas: [home] });
        expect(generic).toMatchObject({ dialect: 'generic', kinds: ['table', 'view'] });
        const wanted = home === null ? 0 : indexOfSchema(generic, home);
        const names = kind => generic.objects.filter(o => o[0] === wanted && o[1] === kind)
          .map(o => o[2]).filter(n => mine.test(n)).sort();
        // what the native queries hide and a driver lists: a partition, a materialized view's container
        const hidden = n => n !== 'parted_2024' && n !== 'MYPDCAT_MV';
        expect(names('table').filter(hidden)).toEqual(namesOf(body, 'table', home, mine));
        expect(names('view').filter(hidden)).toEqual(namesOf(body, 'view', home, mine).filter(hidden));
        expect(generic.cols.length).toBeGreaterThan(0);
      });

      it('cuts a group at the object budget and says so', async () => {
        const cut = await outline(dialect, { maxObjects: 2, schemas: [home] });
        expect(objectsOf(cut, 'table', home)).toHaveLength(2);
        expect(cut.truncated).toEqual(expect.arrayContaining([[home === null ? 0 : indexOfSchema(cut, home), 'table']]));
      });

      it('leaves nothing behind: an empty temp directory', () => {
        expect(fs.readdirSync(tmpDir)).toEqual([]);
      });
    });
  });

  if (live.includes('mysql')) {
    describe('mysql without a database in the url', () => {
      it('says so for every kind and for the columns, and lists nothing', async () => {
        const conn = connOf('mysql');
        conn.properties.url = conn.properties.url.replace('/tdtest', '/');
        const body = await readCatalog({}, {}, conn, { op: 'outline', schemas: null }).promise;
        expect(body.database).toBe('');
        expect(body.objects).toEqual([]);
        expect(body.failures.map(f => [f.kind, f.code]).sort())
          .toEqual(body.kinds.map(k => [k, 'NO_DATABASE']).sort());
        expect(body.columns).toEqual([expect.objectContaining({ status: 'left_out', reason: 'FAILED', code: 'NO_DATABASE' })]);
      });
    });
  }

  it('does not print the password into any failure', async () => {
    const dialect = live[0];
    const conn = connOf(dialect);
    conn.properties.password = `${PW}x`;
    const failure = await readCatalog({}, {}, conn, { op: 'outline', schemas: null }).promise.catch(e => e);
    expect(failure.code).toBe('LOGIN_FAILED');
    expect(JSON.stringify(failure)).not.toContain(PW);
  });
});
