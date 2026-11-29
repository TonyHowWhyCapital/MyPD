import { reverseTables, carryDomains } from '../src/lib/reverse_tables';
import { connProperties } from '../src/lib/db_database';

const body = require('./fixtures/reverse_people_body');

jest.mock('../src/lib/middle', () => ({ connectDB: jest.fn(), listColumnDomains: jest.fn() }));
const middle = require('../src/lib/middle');

const dataSource = { dbConn: [], profile: { sql: { remarkSeparator: ',' } } };
const conn = {
  defKey: 'main_db',
  properties: { url: 'jdbc:mysql://db.local:3306/shop', username: 'app', password: 'secret' },
};
const answer = result => middle.connectDB.mockImplementation((ds, config, params, cmd, cb) => {
  cb(result);
  return { kill: jest.fn() };
});

beforeEach(() => {
  jest.resetAllMocks();
  Math.uuid = () => `id${Math.random()}`;
});

describe('connProperties', () => {
  test('is the properties of the connection, with the database put into the url', () => {
    expect(connProperties(conn, '')).toBe(conn.properties);
    expect(connProperties(conn, 'archive').url).toBe('jdbc:mysql://db.local:3306/archive');
    expect(connProperties(conn, 'archive').username).toBe('app');
    expect(connProperties(null, '')).toEqual({});
  });
});

describe('reverseTables', () => {
  test('asks the engine for the bare names of the tables, on the database it was given', async () => {
    answer({ status: 'SUCCESS', body: body() });
    await reverseTables({
      dataSource, config: {}, conn, database: 'archive', names: ['People', 'Order_Items'],
    });
    const [, , params, cmd] = middle.connectDB.mock.calls[0];
    expect(cmd).toBe('DBReverseGetTableDDL');
    expect(params).toMatchObject({
      tables: 'People,Order_Items', url: 'jdbc:mysql://db.local:3306/archive', username: 'app',
    });
  });

  test('reads the tables a few at a time, one call after the other, and says how far it is', async () => {
    const names = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const pending = [];
    middle.connectDB.mockImplementation((ds, config, params, cmd, cb) => {
      pending.push(() => cb({ status: 'SUCCESS', body: params.tables.split(',').map(defKey => ({ defKey, fields: [], indexes: [] })) }));
      return { kill: jest.fn() };
    });
    const progress = [];
    const read = reverseTables({
      dataSource, config: {}, conn, database: '', names, onProgress: p => progress.push(p),
    });
    await new Promise(resolve => setImmediate(resolve));
    expect(middle.connectDB).toHaveBeenCalledTimes(1);
    expect(middle.connectDB.mock.calls[0][2].tables).toBe('T1,T2,T3,T4,T5');
    pending.shift()();
    await new Promise(resolve => setImmediate(resolve));
    expect(middle.connectDB).toHaveBeenCalledTimes(2);
    expect(middle.connectDB.mock.calls[1][2].tables).toBe('T6,T7');
    pending.shift()();
    const entities = await read;
    expect(entities.map(e => e.defKey)).toEqual(names);
    expect(progress).toEqual([
      { stage: 'read', done: 0, total: 7 },
      { stage: 'read', done: 5, total: 7 },
      { stage: 'read', done: 7, total: 7 },
    ]);
  });

  test('a failure of a later call fails the read, and no call follows it', async () => {
    middle.connectDB
      .mockImplementationOnce((ds, config, params, cmd, cb) => cb({ status: 'SUCCESS', body: [] }))
      .mockImplementationOnce((ds, config, params, cmd, cb) => cb({ status: 'FAILED', body: 'lost' }));
    await expect(reverseTables({
      dataSource, config: {}, conn, database: '', names: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11'],
    })).rejects.toThrow('lost');
    expect(middle.connectDB).toHaveBeenCalledTimes(2);
  });

  test('gives the entities as the wizard would: case of the database, remark of the project', async () => {
    answer({ status: 'SUCCESS', body: body() });
    const [people, items] = await reverseTables({
      dataSource, config: {}, conn, database: '', names: ['People', 'Order_Items'],
    });
    expect(people).toMatchObject({ defKey: 'People', defName: 'Person;who lives here', type: 'P' });
    expect(people.fields.map(f => f.defKey)).toEqual(['Id', 'Name', 'Age']);
    expect(items.defKey).toBe('Order_Items');
    expect(people.group).toBeUndefined();
  });

  test('a table the engine does not return is missing from the answer', async () => {
    answer({ status: 'SUCCESS', body: [] });
    await expect(reverseTables({
      dataSource, config: {}, conn, database: '', names: ['Elsewhere'],
    })).resolves.toEqual([]);
  });

  test('a failure of the engine rejects with its own text', async () => {
    answer({ status: 'FAILED', body: 'no route to host' });
    await expect(reverseTables({
      dataSource, config: {}, conn, database: '', names: ['People'],
    })).rejects.toThrow('no route to host');
  });

  test('does not read the domains of a database that keeps none', async () => {
    answer({ status: 'SUCCESS', body: body() });
    await reverseTables({ dataSource, config: {}, conn, database: '', names: ['People'] });
    expect(middle.listColumnDomains).not.toHaveBeenCalled();
  });

  test('marks the columns with the domains a PostgreSQL database records', async () => {
    answer({ status: 'SUCCESS', body: body() });
    middle.listColumnDomains.mockResolvedValue([
      { table: 'people', column: 'name', domain: 'Short_Name', type: 'varchar', len: 30, scale: '' },
    ]);
    const pg = { defKey: 'pg', properties: { url: 'jdbc:postgresql://db.local/shop' } };
    const progress = [];
    const [people] = await reverseTables({
      dataSource, config: {}, conn: pg, database: '', names: ['People'], onProgress: p => progress.push(p),
    });
    expect(people.fields.find(f => f.defKey === 'Name')).toMatchObject({ domainKey: 'Short_Name', len: 30 });
    expect(progress[progress.length - 1]).toEqual({ stage: 'domains' });
  });

  test('a domain read that fails tells the caller and the reverse goes on', async () => {
    answer({ status: 'SUCCESS', body: body() });
    middle.listColumnDomains.mockRejectedValue(new Error('denied'));
    const onDomainFail = jest.fn();
    const pg = { defKey: 'pg', properties: { url: 'jdbc:sqlserver://db.local' } };
    const [people] = await reverseTables({
      dataSource, config: {}, conn: pg, database: '', names: ['People'], onDomainFail,
    });
    expect(onDomainFail).toHaveBeenCalledTimes(1);
    expect(people.fields).toHaveLength(3);
  });
});

describe('carryDomains', () => {
  test('reads the domains once for any number of calls', async () => {
    middle.listColumnDomains.mockResolvedValue([]);
    const carry = carryDomains(dataSource, {}, { url: 'jdbc:postgresql://h/d' });
    await carry([{ defKey: 'a', fields: [] }]);
    await carry([{ defKey: 'b', fields: [] }]);
    expect(middle.listColumnDomains).toHaveBeenCalledTimes(1);
  });
});
