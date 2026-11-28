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

      describe('the other kinds', () => {
        const KINDS = {
          mssql: ['table', 'view', 'procedure', 'function', 'sequence', 'trigger', 'synonym'],
          mysql: ['table', 'view', 'procedure', 'function', 'trigger'],
          postgresql: ['table', 'view', 'procedure', 'function', 'sequence', 'trigger'],
          oracle: ['table', 'view', 'procedure', 'function', 'sequence', 'trigger', 'synonym'],
        }[dialect];
        const WANTED = {
          mssql: {
            procedure: ['close_month'], function: ['add_one', 'rows_of'], sequence: ['free_seq'],
            trigger: ['customers_ins'], synonym: ['cust_syn'],
          },
          mysql: {
            procedure: ['close_month', 'twin'], function: ['add_one', 'twin'], trigger: ['customers_ins'],
          },
          postgresql: {
            procedure: ['close_month'],
            function: ['add', 'add', 'rows_of', 'split_total', 'stamp'],
            sequence: ['free_seq'],
            trigger: ['customers_ins'],
          },
          oracle: {
            procedure: ['MYPDCAT_CLOSE_MONTH'], function: ['MYPDCAT_ADD_ONE'], sequence: ['MYPDCAT_FREE_SEQ'],
            trigger: ['MYPDCAT_CUST_TRG'], synonym: ['MYPDCAT_SYN'],
          },
        }[dialect];

        it('says which kinds the dialect has, in the order of the tree', () => {
          expect(body.kinds).toEqual(KINDS);
        });

        it('lists the objects of each kind', () => {
          Object.keys(WANTED).forEach((kind) => {
            expect([kind, namesOf(body, kind, home, mine)]).toEqual([kind, [...WANTED[kind]].sort()]);
          });
          expect(body.failures).toEqual([]);
        });

        it('puts a trigger under its table', () => {
          const [trigger] = objectsOf(body, 'trigger', home).filter(o => mine.test(o[2]));
          expect(trigger[5]).toBe(dialect === 'oracle' ? 'MYPDCAT_CUSTOMERS' : 'customers');
          expect(objectsOf(body, 'table', home).map(o => o[5])).toEqual(objectsOf(body, 'table', home).map(() => null));
        });

        it('leaves what a person did not make out of the lists', () => {
          if (dialect === 'postgresql') {
            // serial gave Orders a sequence of its own, owned by the column; hstore gave the schema functions
            expect(namesOf(body, 'sequence', home)).toEqual(['free_seq']);
            expect(namesOf(body, 'function', home)).not.toContain('akeys');
            expect(namesOf(body, 'function', home)).toHaveLength(5);
          }
          if (dialect === 'oracle') {
            // identity gave Orders a system sequence; the dropped table is in the recycle bin, whose
            // objects have BIN$ names (this server does not even show them in ALL_*)
            expect(namesOf(body, 'sequence', home)).toEqual(['MYPDCAT_FREE_SEQ']);
            ['table', 'trigger', 'view'].forEach(kind => expect(
              namesOf(body, kind, home).filter(n => /^BIN\$|MYPDCAT_GONE/.test(n)),
            ).toEqual([]));
          }
        });

        it('gives overloads of PostgreSQL their identity arguments, which tell them apart', () => {
          if (dialect !== 'postgresql') {
            return;
          }
          const specifics = objectsOf(body, 'function', home).filter(o => o[2] === 'add').map(o => o[3]).sort();
          expect(specifics).toEqual(['a integer, b integer', 'a numeric, b numeric']);
          expect(objectsOf(body, 'procedure', home)[0][3]).toBe('IN p_from date, INOUT p_total numeric');
          expect(objectsOf(body, 'function', home).find(o => o[2] === 'stamp')[3]).toBe('');
          expect(objectsOf(body, 'view', home)[0][3]).toBeNull();
        });

        it('reads the comment of a routine and the target of a synonym', () => {
          if (dialect === 'mysql') {
            expect(commentOf(body, 'procedure', 'close_month', home)).toBe('closes it');
          }
          if (dialect === 'mssql') {
            expect(commentOf(body, 'synonym', 'cust_syn', home)).toBe('[mypdcat].[customers]');
          }
          if (dialect === 'oracle') {
            expect(commentOf(body, 'synonym', 'MYPDCAT_SYN', home)).toBe('TDTEST.MYPDCAT_CUSTOMERS');
          }
        });

        it('finds a routine again by the identity the outline gave it', async () => {
          const f = objectsOf(body, 'function', home).find(o => /add|ADD_ONE/.test(o[2]));
          const ref = {
            kind: 'function', schema: home, name: f[2], parent: null, specific: f[3],
          };
          const answers = (await readCatalog({}, {}, connFor(dialect), { op: 'details', objects: [ref] }).promise).objects;
          expect(answers[0]).toMatchObject({ status: 'ok', details: { kind: 'routine' } });
        });
      });

      describe('details', () => {
        const NAMES = {
          customers: dialect === 'oracle' ? 'MYPDCAT_CUSTOMERS' : 'customers',
          orders: dialect === 'oracle' ? 'mypdcat_Orders' : 'Orders',
          pair: dialect === 'oracle' ? 'mypdcat.a.b' : 'a.b',
          view: dialect === 'oracle' ? 'MYPDCAT_CUSTOMER_NAMES' : 'customer_names',
        };
        const up = n => (dialect === 'oracle' ? n.toUpperCase() : n);
        const ref = (kind, name, more = {}) => ({
          kind, schema: home, name, parent: null, specific: null, ...more,
        });
        const details = (refs, more = {}) => readCatalog({}, {}, connFor(dialect), {
          op: 'details', objects: refs, ...more,
        }).promise.then(b => b.objects);
        const one = async (kind, name, more = {}) => (await details([ref(kind, name)], more))[0];
        const primary = d => d.keys.find(k => k[1] === 'primary');
        const foreign = d => d.keys.filter(k => k[1] === 'foreign');

        it('reads a table: columns with their marks and comments, the primary key, the foreign key', async () => {
          const orders = (await one('table', NAMES.orders)).details;
          expect(orders.columns.map(c => [c[0], c[3]])).toEqual([
            [up('order_id'), 'primary'], [up('customer_id'), 'foreign'], [up('total'), null],
          ]);
          expect(primary(orders)).toMatchObject({ 2: [up('order_id')], 3: null, 4: null });
          expect(foreign(orders)).toHaveLength(1);
          expect(foreign(orders)[0].slice(2)).toEqual([
            [up('customer_id')], home, NAMES.customers, [up('id')],
          ]);
          const customers = (await one('table', NAMES.customers)).details;
          expect(customers.columns.find(c => c[0] === up('name'))).toEqual(
            [up('name'), expect.any(String), false, null, 'full name'],
          );
        });

        it('reads the indexes with their columns in order, the one behind the primary key too', async () => {
          const { indexes } = (await one('table', NAMES.orders)).details;
          const byColumns = cols => indexes.find(i => i[2].join() === cols.map(up).join());
          expect(byColumns(['total'])).toMatchObject({ 1: false });
          expect(byColumns(['customer_id', 'order_id'])).toMatchObject({ 1: true });
          expect(byColumns(['order_id'])).toMatchObject({ 1: true });
          expect(indexes).toHaveLength(3);
        });

        it('reads a composite primary key in order, and a name with a dot as it is', async () => {
          const pair = (await one('table', NAMES.pair)).details;
          expect(primary(pair)[2]).toEqual([up('x'), up('y')]);
          expect(pair.columns.map(c => c[3])).toEqual(['primary', 'primary']);
        });

        it('reads a view as its columns', async () => {
          const view = (await one('view', NAMES.view)).details;
          expect(view.kind).toBe('view');
          expect(view.columns.map(c => c[0])).toEqual([up('id'), up('name')]);
        });

        it('answers each ref in its place, and what is gone fails alone', async () => {
          const answers = await details([
            ref('table', NAMES.orders), ref('table', 'mypdcat_vanished'), ref('view', NAMES.view),
          ]);
          expect(answers.map(a => a.status)).toEqual(['ok', 'failed', 'ok']);
          expect(answers[1]).toMatchObject({ code: 'OBJECT_MISSING' });
        });

        it('takes fifty tables in one call', async () => {
          const answers = await details(Array.from({ length: 50 }, () => ref('table', NAMES.customers)));
          expect(answers).toHaveLength(50);
          expect(answers.every(a => a.status === 'ok')).toBe(true);
        });

        it('reads keys and columns the same through DatabaseMetaData alone', async () => {
          const native = (await one('table', NAMES.orders)).details;
          const generic = (await one('table', NAMES.orders, { as: 'generic' })).details;
          expect(generic.columns.map(c => [c[0], c[3]])).toEqual(native.columns.map(c => [c[0], c[3]]));
          expect(generic.keys.map(k => k.slice(1))).toEqual(native.keys.map(k => k.slice(1)));
        });

        const ROUTINES = {
          mssql: [
            [ref('procedure', 'close_month'), [['@p_from', 'date', 'in'], ['@p_total', 'decimal(10,2)', 'inout']], 'none'],
            [ref('function', 'add_one'), [['@a', 'int', 'in']], 'scalar'],
            [ref('function', 'rows_of'), [['@n', 'int', 'in']], 'table'],
          ],
          mysql: [
            [ref('procedure', 'close_month'), [['p_from', 'date', 'in'], ['p_total', 'decimal(10,2)', 'inout']], 'none'],
            [ref('function', 'add_one'), [['a', 'int', 'in']], 'scalar'],
            // a procedure and a function of one name keep their own parameters
            [ref('procedure', 'twin'), [['only_in', 'int', 'in']], 'none'],
            [ref('function', 'twin'), [['f1', 'int', 'in'], ['f2', 'int', 'in']], 'scalar'],
          ],
          postgresql: [
            [ref('function', 'add', { specific: 'a integer, b integer' }), [['a', 'integer', 'in'], ['b', 'integer', 'in']], 'scalar'],
            [ref('function', 'add', { specific: 'a numeric, b numeric' }), [['a', 'numeric', 'in'], ['b', 'numeric', 'in']], 'scalar'],
            [ref('function', 'split_total', { specific: 'amount numeric, OUT whole integer, OUT frac numeric' }),
              [['amount', 'numeric', 'in'], ['whole', 'integer', 'out'], ['frac', 'numeric', 'out']], 'scalar'],
            [ref('function', 'rows_of', { specific: 'n integer' }), [['n', 'integer', 'in']], 'table'],
            [ref('procedure', 'close_month', { specific: 'IN p_from date, INOUT p_total numeric' }),
              [['p_from', 'date', 'in'], ['p_total', 'numeric', 'inout']], 'none'],
            [ref('function', 'stamp', { specific: '' }), [], 'scalar'],
          ],
          oracle: [
            [ref('procedure', 'MYPDCAT_CLOSE_MONTH'), [['P_FROM', 'DATE', 'in'], ['P_TOTAL', 'NUMBER', 'inout']], 'none'],
            [ref('function', 'MYPDCAT_ADD_ONE'), [['A', 'NUMBER', 'in']], 'scalar'],
          ],
        }[dialect];

        it('reads the parameters and what a routine returns', async () => {
          const answers = await details(ROUTINES.map(r => r[0]));
          answers.forEach((a, i) => {
            expect(a).toMatchObject({ status: 'ok', details: { kind: 'routine' } });
            expect(a.details.params).toEqual(ROUTINES[i][1]);
            expect(a.details.returns).toBe(ROUTINES[i][2]);
          });
        });

        it('fails a routine that is not there, by schema and name, and on PostgreSQL by its arguments', async () => {
          const missing = [ref('function', up('mypdcat_nope'))];
          if (dialect === 'postgresql') {
            missing.push(ref('function', 'add', { specific: 'x boolean' }));
          }
          const answers = await details(missing);
          expect(answers.map(a => a.code)).toEqual(missing.map(() => 'OBJECT_MISSING'));
        });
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

  if (live.includes('postgresql')) {
    describe('postgresql: a kind the server cannot read', () => {
      const conn = connOf('postgresql');
      beforeAll(async () => {
        await runStatements('postgresql', conn, FIXTURES.postgresql.down);
        expect(await runStatements('postgresql', conn, FIXTURES.postgresql.up)).toEqual([]);
      });
      afterAll(() => runStatements('postgresql', conn, FIXTURES.postgresql.down));

      it('fails alone, in the middle of a transaction, and the kinds after it are still listed', async () => {
        // with a server of version 9 assumed, the functions are asked for by proisagg, which this
        // server does not have any more: a real error that aborts the transaction until the rollback
        const body = await readCatalog({}, {}, conn, { op: 'outline', schemas: ['mypdcat'], major: 9 }).promise;
        const at = indexOfSchema(body, 'mypdcat');
        expect(body.failures).toEqual([expect.objectContaining({ schemaIndex: at, kind: 'function', code: expect.any(String) })]);
        expect(body.failures[0].message).toMatch(/proisagg/);
        expect(objectsOf(body, 'function', 'mypdcat')).toEqual([]);
        expect(namesOf(body, 'table', 'mypdcat').length).toBeGreaterThan(0);
        expect(namesOf(body, 'sequence', 'mypdcat')).toEqual(['free_seq']);
        expect(namesOf(body, 'trigger', 'mypdcat')).toEqual(['customers_ins']);
        // before version 11 there are no procedures: the kind is there and empty
        expect(namesOf(body, 'procedure', 'mypdcat')).toEqual([]);
        expect(body.columns.find(c => c.schemaIndex === at)).toEqual({ schemaIndex: at, status: 'ok' });
      });
    });
  }

  if (live.includes('mssql')) {
    describe('mssql: a kind the server is too old for', () => {
      const conn = connOf('mssql');
      beforeAll(async () => {
        await runStatements('mssql', conn, FIXTURES.mssql.down);
        expect(await runStatements('mssql', conn, FIXTURES.mssql.up)).toEqual([]);
      });
      afterAll(() => runStatements('mssql', conn, FIXTURES.mssql.down));

      it('fails sequences alone when the version is older than 2012, and lists the rest', async () => {
        const body = await readCatalog({}, {}, conn, { op: 'outline', schemas: ['mypdcat'], major: 10 }).promise;
        const at = indexOfSchema(body, 'mypdcat');
        expect(body.failures).toEqual([{
          schemaIndex: at, kind: 'sequence', code: 'NOT_SUPPORTED', message: expect.any(String),
        }]);
        expect(namesOf(body, 'function', 'mypdcat')).toEqual(['add_one', 'rows_of']);
        expect(namesOf(body, 'trigger', 'mypdcat')).toEqual(['customers_ins']);
      });
    });
  }

  if (live.includes('oracle')) {
    describe('oracle: other schemas on demand', () => {
      it('lists the schemas of the frame at first and reads the objects of one when asked', async () => {
        const first = await outline('oracle');
        const others = first.schemas.filter(s => !s.current);
        expect(others.length).toBeGreaterThan(0);
        expect(first.objects.every(o => o[0] === 0)).toBe(true);
        const asked = await outline('oracle', { schemas: [others[0].name] });
        expect(asked.schemas.filter(s => s.listed).map(s => s.name)).toEqual([others[0].name]);
        expect(asked.schemas.map(s => s.name)).toEqual(first.schemas.map(s => s.name));
        // every kind answers for it, none fails
        expect(asked.failures).toEqual([]);
        expect(asked.columns).toEqual([expect.objectContaining({ status: 'ok' })]);
      });

      it('does not read a schema the frame does not list', async () => {
        const asked = await outline('oracle', { schemas: ['SYS'] });
        expect(asked.schemas.filter(s => s.listed)).toEqual([]);
        expect(asked.objects).toEqual([]);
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
