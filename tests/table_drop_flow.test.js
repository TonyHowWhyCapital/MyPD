/**
 * @jest-environment jsdom
 */
import { createTableDrop } from '../src/app/main/tableDrop';

const body = require('./fixtures/reverse_people_body');

jest.mock('components', () => ({
  Modal: { error: jest.fn(), confirm: jest.fn() },
  Message: { warring: jest.fn() },
  Terminal: () => null,
  FormatMessage: Object.assign(() => null, {
    string: ({ id, data }) => (data ? `${id} ${JSON.stringify(data)}` : id),
  }),
}), { virtual: true });
jest.mock('../src/lib/middle', () => ({
  connectDB: jest.fn(),
  listColumnDomains: jest.fn(),
  getLogPath: () => '/log',
  showItemInFolder: jest.fn(),
}));

const { Modal } = require('components');
const middle = require('../src/lib/middle');

const conn = {
  defKey: 'main_db', defName: 'Main', properties: { url: 'jdbc:mysql://db.local/shop', username: 'app' },
};
let dataSource;
let page;
let pending;
let drop;
let progress;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

// the engine answers when the test says so
const engineHolds = () => middle.connectDB.mockImplementation((ds, config, params, cmd, cb) => {
  pending = cb;
  return { kill: jest.fn() };
});
const engineAnswers = result => middle.connectDB.mockImplementation((ds, config, params, cmd, cb) => {
  cb(result);
  return { kill: jest.fn() };
});

beforeEach(() => {
  jest.resetAllMocks();
  Math.uuid = () => `id${Math.random()}`;
  dataSource = { dbConn: [conn], entities: [{ id: 'e1', defKey: 'orders' }], views: [{ id: 'v1', defKey: 'v_sum' }] };
  page = {
    getDataSource: () => dataSource,
    getConfig: () => ({}),
    busy: { current: false },
    openProgress: jest.fn(() => progress),
    addToProject: jest.fn((entities, key, groups, { done, loading }) => {
      loading.open();
      loading.close();
      done(true);
    }),
  };
  progress = { set: jest.fn(), close: jest.fn() };
  drop = createTableDrop(page);
});

const dropOf = (names, extra = {}) => ({
  connKey: 'main_db', database: '', tables: names.map(name => ({ schema: null, name })), group: null, ...extra,
});
const errorTitles = () => Modal.error.mock.calls.map(([arg]) => arg.title);
const errorMessages = () => Modal.error.mock.calls.map(([arg]) => arg.message);

describe('a table dropped on the model tree', () => {
  test('a connection that is gone is an error, and nothing is read', async () => {
    engineAnswers({ status: 'SUCCESS', body: body() });
    await expect(drop(dropOf(['People'], { connKey: 'gone' }))).resolves.toBe(false);
    expect(errorMessages()).toEqual(['tableDrop.noConnection']);
    expect(middle.connectDB).not.toHaveBeenCalled();
    expect(page.busy.current).toBe(false);
  });

  test('a new table is read by its name, put in the group and added with a message naming it', async () => {
    engineAnswers({ status: 'SUCCESS', body: body().slice(0, 1) });
    await expect(drop(dropOf(['People'], { group: 'g1', database: 'archive' }))).resolves.toBe(true);
    const [, , params, cmd] = middle.connectDB.mock.calls[0];
    expect(cmd).toBe('DBReverseGetTableDDL');
    expect(params).toMatchObject({ tables: 'People', url: 'jdbc:mysql://db.local/archive' });
    expect(Modal.confirm).not.toHaveBeenCalled();
    const [entities, key, groups, options] = page.addToProject.mock.calls[0];
    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({ defKey: 'People', group: 'g1', type: 'P' });
    expect(key).toBe('main_db');
    expect(groups).toEqual([]);
    expect(options.title).toBe('tableDrop.added {"name":"People"}');
    expect(page.openProgress).toHaveBeenCalledTimes(1);
    expect(progress.close).toHaveBeenCalled();
    expect(page.busy.current).toBe(false);
  });

  test('several tables are read a few at a time, and the bar counts them and then adds them', async () => {
    const names = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    middle.connectDB.mockImplementation((ds, config, params, cmd, cb) => cb({
      status: 'SUCCESS', body: params.tables.split(',').map(defKey => ({ defKey, fields: [], indexes: [] })),
    }));
    await expect(drop(dropOf(names))).resolves.toBe(true);
    expect(middle.connectDB).toHaveBeenCalledTimes(2);
    expect(page.addToProject.mock.calls[0][0].map(e => e.defKey)).toEqual(names);
    expect(page.addToProject.mock.calls[0][3].title).toBe('tableDrop.addedMany {"count":7}');
    expect(progress.set.mock.calls.map(([percent, words]) => [Math.round(percent), words])).toEqual([
      [5, 'tableDrop.reading {"done":0,"total":7}'],
      [62, 'tableDrop.reading {"done":5,"total":7}'],
      [85, 'tableDrop.reading {"done":7,"total":7}'],
      [95, 'tableDrop.adding'],
    ]);
    expect(progress.close).toHaveBeenCalled();
  });

  test('with no group the table is not put in one', async () => {
    engineAnswers({ status: 'SUCCESS', body: body().slice(0, 1) });
    await drop(dropOf(['People']));
    expect(page.addToProject.mock.calls[0][0][0].group).toBeUndefined();
  });

  describe('a table of that name is in the model already', () => {
    const ask = () => Modal.confirm.mock.calls[0][0];

    test('asks first, whatever the case, and reads nothing before the answer', async () => {
      engineAnswers({ status: 'SUCCESS', body: [{ ...body()[0], defKey: 'ORDERS' }] });
      const result = drop(dropOf(['ORDERS']));
      expect(ask().message).toBe('tableDrop.confirmMessage {"names":"ORDERS"}');
      expect(middle.connectDB).not.toHaveBeenCalled();
      expect(page.busy.current).toBe(true);
      ask().onOk();
      await expect(result).resolves.toBe(true);
      expect(page.addToProject.mock.calls[0][3].title).toBe('tableDrop.updated {"name":"ORDERS"}');
    });

    test('two tables that are both in the model are said to be updated, with no word of adding', async () => {
      const both = [{ ...body()[0], defKey: 'orders' }, { ...body()[1], defKey: 'items' }];
      dataSource.entities.push({ id: 'e2', defKey: 'items' });
      engineAnswers({ status: 'SUCCESS', body: both });
      const result = drop(dropOf(['orders', 'items']));
      ask().onOk();
      await result;
      expect(page.addToProject.mock.calls[0][3].title).toBe('tableDrop.updatedMany {"count":2}');
    });

    test('a cancel changes nothing, and the next drop is taken', async () => {
      engineAnswers({ status: 'SUCCESS', body: body() });
      const result = drop(dropOf(['orders']));
      ask().onCancel();
      await expect(result).resolves.toBe(false);
      expect(middle.connectDB).not.toHaveBeenCalled();
      expect(page.addToProject).not.toHaveBeenCalled();
      expect(page.busy.current).toBe(false);
    });

    test('two tables, one of them in the model, are told apart in the message', async () => {
      const both = [{ ...body()[0], defKey: 'orders' }, body()[1]];
      engineAnswers({ status: 'SUCCESS', body: both });
      const result = drop(dropOf(['orders', 'Order_Items']));
      ask().onOk();
      await result;
      expect(page.addToProject.mock.calls[0][3].title).toBe('tableDrop.mixed {"added":1,"updated":1}');
    });
  });

  test('a view of that name is an error: the model keeps a table and a view apart by name', async () => {
    engineAnswers({ status: 'SUCCESS', body: body() });
    await expect(drop(dropOf(['V_SUM']))).resolves.toBe(false);
    expect(errorMessages()).toEqual(['tableDrop.viewNamed {"names":"V_SUM"}']);
    expect(Modal.confirm).not.toHaveBeenCalled();
    expect(middle.connectDB).not.toHaveBeenCalled();
  });

  test('a name the engine returns no table for is an error naming it', async () => {
    engineAnswers({ status: 'SUCCESS', body: [] });
    await expect(drop(dropOf(['Elsewhere']))).resolves.toBe(false);
    expect(errorMessages()).toEqual(['tableDrop.notFound {"names":"Elsewhere"}']);
    expect(page.addToProject).not.toHaveBeenCalled();
    expect(progress.close).toHaveBeenCalled();
    expect(page.busy.current).toBe(false);
  });

  test('of two tables the one returned is added and the other is named in the error', async () => {
    engineAnswers({ status: 'SUCCESS', body: body().slice(0, 1) });
    await expect(drop(dropOf(['People', 'Elsewhere']))).resolves.toBe(true);
    expect(page.addToProject.mock.calls[0][0].map(e => e.defKey)).toEqual(['People']);
    expect(errorMessages()).toEqual(['tableDrop.notFound {"names":"Elsewhere"}']);
  });

  test('a failure of the engine shows the dialog of the wizard with its text, and frees the drop', async () => {
    engineAnswers({ status: 'FAILED', body: 'no route to host' });
    await expect(drop(dropOf(['People']))).resolves.toBe(false);
    expect(errorTitles()).toEqual(['dbReverseParse.parseDbError']);
    expect(page.addToProject).not.toHaveBeenCalled();
    expect(progress.close).toHaveBeenCalled();
    expect(page.busy.current).toBe(false);
  });

  test('a project that cannot take the table is told as not made', async () => {
    engineAnswers({ status: 'SUCCESS', body: body().slice(0, 1) });
    page.addToProject.mockImplementation((e, k, g, { done }) => done(false));
    await expect(drop(dropOf(['People']))).resolves.toBe(false);
    expect(page.busy.current).toBe(false);
  });

  test('a second drop while one is being read is ignored, and a later one is taken', async () => {
    engineHolds();
    const first = drop(dropOf(['People']));
    await expect(drop(dropOf(['Order_Items']))).resolves.toBe(false);
    expect(middle.connectDB).toHaveBeenCalledTimes(1);
    pending({ status: 'SUCCESS', body: body().slice(0, 1) });
    await expect(first).resolves.toBe(true);
    engineAnswers({ status: 'SUCCESS', body: body().slice(1) });
    await expect(drop(dropOf(['Order_Items']))).resolves.toBe(true);
    await flush();
    expect(middle.connectDB).toHaveBeenCalledTimes(2);
  });

  test('a drop while the question about an existing table is open is ignored too', async () => {
    engineAnswers({ status: 'SUCCESS', body: body() });
    drop(dropOf(['orders']));
    await expect(drop(dropOf(['People']))).resolves.toBe(false);
    expect(Modal.confirm).toHaveBeenCalledTimes(1);
    expect(middle.connectDB).not.toHaveBeenCalled();
  });
});
