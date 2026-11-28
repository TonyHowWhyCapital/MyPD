import {
  CANCELLED, objectId, ready, schemaKey,
} from '../src/lib/sqlconsole/catalog/model';
import { MAX_DETAILS } from '../src/lib/sqlconsole/catalog/read';
import {
  KEEP_SOURCES, KEEP_UNHELD, acquire, ask, markStale, resetCatalogs, setCalls, subscribe, view,
} from '../src/lib/sqlconsole/catalog/store';
import {
  contentsOf, failure, objectOf, outlineOf, refOf, table,
} from './sqlconsole_catalog_fixtures';

// Calls that answer when the test says so. Each call made is logged with its parameters and its
// resolve and reject; cancelling one rejects it with CANCELLED, as read.js does.
const fakeCalls = () => {
  const log = { outline: [], details: [], source: [] };
  const make = lane => (shell, target, arg) => {
    const made = { shell, target, arg };
    made.promise = new Promise((resolve, reject) => Object.assign(made, { resolve, reject }));
    made.cancel = jest.fn(() => made.reject({ code: CANCELLED, message: '' }));
    log[lane].push(made);
    return made;
  };
  return {
    log,
    calls: { outlineCall: make('outline'), detailsCall: make('details'), sourceCall: make('source') },
  };
};

const flush = () => new Promise(resolve => setImmediate(resolve));
const shell = { projectFile: 'p1', getDataSource: () => ({}), getConfig: () => ({}) };
const targetOf = (name = 'a') => ({
  key: `cat:${name}`, connKey: 'c1', database: '', dialect: 'postgresql', title: { conn: name, database: '' },
});

const outline = outlineOf({ dialect: 'postgresql', schemas: ['public', 'sales'] });
const answer = (names = ['public', 'sales'], more = {}) => ({
  outline,
  contents: new Map(names.map(name => [schemaKey(name), contentsOf([['table', [table(name, 'orders')]]])])),
  ...more,
});
const ref = (name = 'orders', kind = 'table') => refOf(kind, 'public', name);
const detail = n => ready({ kind: 'table', columns: [{ name: `c${n}` }], indexes: [], keys: [] });

let fake;
let release;
const open = (name = 'a', project = 'p1') => {
  const target = targetOf(name);
  release = acquire(target, project);
  return target.key;
};

beforeEach(() => {
  resetCatalogs();
  fake = fakeCalls();
  setCalls(fake.calls);
});
afterEach(resetCatalogs);

describe('the outline', () => {
  test('is asked for once, whoever asks and however often', async () => {
    const key = open();
    expect(view(key).outline.status).toBe('idle');
    ask(key, { type: 'outline' }, shell);
    ask(key, { type: 'outline' }, shell);
    expect(view(key).outline.status).toBe('loading');
    expect(fake.log.outline).toHaveLength(1);
    expect(fake.log.outline[0]).toMatchObject({ arg: null, shell });
    fake.log.outline[0].resolve(answer());
    await flush();
    expect(view(key).outline).toEqual(ready(outline));
    expect(view(key).schemas.size).toBe(2);
    ask(key, { type: 'outline' }, shell);
    expect(fake.log.outline).toHaveLength(1);
  });

  test('two tabs on one target share one load, and both hear of it', async () => {
    const key = open();
    const second = acquire(targetOf('a'), 'p1');
    const heard = [jest.fn(), jest.fn()];
    heard.forEach(fn => subscribe(key, fn));
    ask(key, { type: 'outline' }, shell);
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].resolve(answer());
    await flush();
    expect(fake.log.outline).toHaveLength(1);
    heard.forEach(fn => expect(fn).toHaveBeenCalledTimes(2));
    second();
  });

  test('a view is frozen, new at every change, and what a change leaves alone keeps its identity', async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].resolve(answer());
    await flush();
    const before = view(key);
    expect(Object.isFrozen(before)).toBe(true);
    ask(key, { type: 'details', ref: ref() }, shell);
    const after = view(key);
    expect(after).not.toBe(before);
    expect(after.version).toBeGreaterThan(before.version);
    expect(after.outline).toBe(before.outline);
    expect(after.schemas).toBe(before.schemas);
  });

  test('a failure is a failed load with its message; asking again does not start it again', async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].reject(failure('LOGIN', 'wrong password'));
    await flush();
    expect(view(key).outline).toEqual({ status: 'failed', failure: failure('LOGIN', 'wrong password') });
    ask(key, { type: 'outline' }, shell);
    expect(fake.log.outline).toHaveLength(1);
  });

  test('retry starts a failed load again, and does nothing to one that did not fail', async () => {
    const key = open();
    ask(key, { type: 'retry', request: { type: 'outline' } }, shell);
    expect(fake.log.outline).toHaveLength(0);
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].reject(failure());
    await flush();
    ask(key, { type: 'retry', request: { type: 'outline' } }, shell);
    expect(view(key).outline.status).toBe('loading');
    expect(fake.log.outline).toHaveLength(2);
    ask(key, { type: 'retry', request: { type: 'outline' } }, shell);
    expect(fake.log.outline).toHaveLength(2);
  });

  test('a call that throws, or rejects with anything, is a failed load and never an exception', async () => {
    const key = open();
    setCalls({
      ...fake.calls,
      outlineCall: () => { throw new Error('not implemented'); },
      detailsCall: () => ({ promise: Promise.reject(new TypeError('boom')), cancel() {} }),
    });
    expect(() => ask(key, { type: 'outline' }, shell)).not.toThrow();
    await flush();
    expect(view(key).outline).toEqual({
      status: 'failed', failure: { code: 'CALL_FAILED', message: 'not implemented' },
    });
    ask(key, { type: 'details', ref: ref() }, shell);
    await flush();
    expect(view(key).details.get(objectId(ref()))).toEqual({
      status: 'failed', failure: { code: 'CALL_FAILED', message: 'boom' },
    });
  });

  test('cancel stops the call and gives a cancelled load, which retry can start again', async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    ask(key, { type: 'cancel', lane: 'outline' }, shell);
    expect(fake.log.outline[0].cancel).toHaveBeenCalledTimes(1);
    expect(view(key).outline).toMatchObject({ status: 'failed', failure: { code: CANCELLED } });
    await flush();
    expect(view(key).outline.status).toBe('failed');
    ask(key, { type: 'retry', request: { type: 'outline' } }, shell);
    expect(fake.log.outline).toHaveLength(2);
  });
});

describe('more schemas, when the first outline did not carry them', () => {
  const first = async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].resolve(answer(['public']));
    await flush();
    return key;
  };

  test('are asked for by name, those asked while a call runs leave together, and nothing before the outline', async () => {
    const key = open();
    ask(key, { type: 'schema', schema: 'sales' }, shell);
    expect(fake.log.outline).toHaveLength(0);
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].resolve(answer(['public']));
    await flush();
    ask(key, { type: 'schema', schema: 'sales' }, shell);
    ask(key, { type: 'schema', schema: 'audit' }, shell);
    ask(key, { type: 'schema', schema: 'hr' }, shell);
    expect(fake.log.outline.map(c => c.arg)).toEqual([null, ['sales']]);
    fake.log.outline[1].resolve(answer(['sales']));
    await flush();
    expect(fake.log.outline.map(c => c.arg)).toEqual([null, ['sales'], ['audit', 'hr']]);
    expect(view(key).schemas.get(schemaKey('sales')).status).toBe('ready');
    expect(view(key).schemas.get(schemaKey('public')).status).toBe('ready');
    expect(view(key).outline).toEqual(ready(outline));
  });

  test('a failure is the schemas it was for, and the rest of the tree stays', async () => {
    const key = await first();
    ask(key, { type: 'schema', schema: 'sales' }, shell);
    fake.log.outline[1].reject(failure('DENIED', 'no'));
    await flush();
    expect(view(key).schemas.get(schemaKey('sales'))).toMatchObject({ status: 'failed' });
    expect(view(key).schemas.get(schemaKey('public')).status).toBe('ready');
    ask(key, { type: 'retry', request: { type: 'schema', schema: 'sales' } }, shell);
    expect(view(key).schemas.get(schemaKey('sales')).status).toBe('loading');
    expect(fake.log.outline.map(c => c.arg)).toEqual([null, ['sales'], ['sales']]);
  });
});

describe('details', () => {
  const loaded = async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].resolve(answer());
    await flush();
    return key;
  };
  const names = n => Array.from({ length: n }, (v, i) => ref(`t${i}`));

  test('asked while a call runs are gathered and leave together, MAX_DETAILS at most', async () => {
    const key = await loaded();
    names(121).forEach(r => ask(key, { type: 'details', ref: r }, shell));
    expect(fake.log.details).toHaveLength(1);
    expect(fake.log.details[0].arg).toHaveLength(1);
    fake.log.details[0].resolve([detail(0)]);
    await flush();
    expect(fake.log.details[1].arg).toHaveLength(MAX_DETAILS);
    fake.log.details[1].resolve(fake.log.details[1].arg.map((r, i) => detail(i)));
    await flush();
    expect(fake.log.details[2].arg).toHaveLength(MAX_DETAILS);
    expect(fake.log.details).toHaveLength(3);
    fake.log.details[2].resolve(fake.log.details[2].arg.map((r, i) => detail(i)));
    await flush();
    expect(fake.log.details[3].arg).toHaveLength(121 - 1 - 2 * MAX_DETAILS);
  });

  test('each ref gets its own answer, ready or failed, in the order asked', async () => {
    const key = await loaded();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    ask(key, { type: 'details', ref: ref('b') }, shell);
    ask(key, { type: 'details', ref: ref('c') }, shell);
    fake.log.details[0].resolve([detail(1)]);
    await flush();
    fake.log.details[1].resolve([detail(2), { status: 'failed', failure: failure('GONE', 'dropped') }]);
    await flush();
    const get = name => view(key).details.get(objectId(ref(name)));
    expect(get('a')).toEqual(detail(1));
    expect(get('b')).toEqual(detail(2));
    expect(get('c')).toMatchObject({ status: 'failed', failure: { code: 'GONE' } });
  });

  test('asking for what is loading or ready starts nothing, and a ref without details is no ask', async () => {
    const key = await loaded();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    ask(key, { type: 'details', ref: ref('a') }, shell);
    fake.log.details[0].resolve([detail(1)]);
    await flush();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    ask(key, { type: 'details', ref: refOf('trigger', 'public', 'trg', { parent: 'orders' }) }, shell);
    expect(fake.log.details).toHaveLength(1);
  });

  test('a call that fails fails every ref it carried, and the next batch still goes', async () => {
    const key = await loaded();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    ask(key, { type: 'details', ref: ref('b') }, shell);
    fake.log.details[0].reject(failure('IO', 'tool broke'));
    await flush();
    expect(view(key).details.get(objectId(ref('a'))).status).toBe('failed');
    expect(fake.log.details).toHaveLength(2);
    expect(fake.log.details[1].arg).toEqual([ref('b')]);
  });

  test('cancel stops the call and the refs that wait; a late answer changes nothing', async () => {
    const key = await loaded();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    ask(key, { type: 'details', ref: ref('b') }, shell);
    ask(key, { type: 'cancel', lane: 'details' }, shell);
    expect(fake.log.details[0].cancel).toHaveBeenCalled();
    ['a', 'b'].forEach(name => expect(view(key).details.get(objectId(ref(name)))).toMatchObject({
      status: 'failed', failure: { code: CANCELLED },
    }));
    const frozen = view(key);
    fake.log.details[0].resolve([detail(1)]);
    await flush();
    expect(view(key)).toBe(frozen);
    expect(fake.log.details).toHaveLength(1);
  });

  test('the three lanes run side by side, and a source is asked one at a time', async () => {
    const key = await loaded();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    ask(key, { type: 'source', ref: ref('v', 'view') }, shell);
    ask(key, { type: 'source', ref: ref('p', 'procedure') }, shell);
    ask(key, { type: 'schema', schema: 'audit' }, shell);
    expect([fake.log.details.length, fake.log.source.length, fake.log.outline.length])
      .toEqual([1, 1, 2]);
    fake.log.source[0].resolve({
      text: 'create view', origin: 'database', truncated: false, length: 11,
    });
    await flush();
    expect(fake.log.source).toHaveLength(2);
    expect(view(key).sources.get(objectId(ref('v', 'view'))).status).toBe('ready');
  });

  test('the definitions kept are the newest KEEP_SOURCES', async () => {
    const key = await loaded();
    const refs = Array.from({ length: KEEP_SOURCES + 3 }, (v, i) => ref(`v${i}`, 'view'));
    refs.forEach(r => ask(key, { type: 'source', ref: r }, shell));
    for (let i = 0; i < refs.length; i += 1) {
      fake.log.source[i].resolve({
        text: `v${i}`, origin: 'database', truncated: false, length: 2,
      });
      // eslint-disable-next-line no-await-in-loop
      await flush();
    }
    const kept = Array.from(view(key).sources.keys());
    expect(kept).toHaveLength(KEEP_SOURCES);
    expect(kept[0]).toBe(objectId(refs[3]));
    expect(view(key).sources.get(objectId(refs[0]))).toBeUndefined();
  });

  test('a refreshed object forgets its details and definition, and only when they are settled', async () => {
    const key = await loaded();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    ask(key, { type: 'refreshObject', ref: ref('a') }, shell);
    expect(view(key).details.get(objectId(ref('a'))).status).toBe('loading');
    fake.log.details[0].resolve([detail(1)]);
    await flush();
    ask(key, { type: 'refreshObject', ref: ref('a') }, shell);
    expect(view(key).details.has(objectId(ref('a')))).toBe(false);
    ask(key, { type: 'details', ref: ref('a') }, shell);
    expect(fake.log.details).toHaveLength(2);
  });
});

describe('refresh', () => {
  const loaded = async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].resolve(answer());
    await flush();
    ask(key, { type: 'details', ref: ref('a') }, shell);
    fake.log.details[0].resolve([detail(1)]);
    await flush();
    return key;
  };

  test('reads behind what is shown, then swaps everything and drops the details', async () => {
    const key = await loaded();
    const old = view(key);
    markStale(key);
    expect(view(key).stale).toBe(true);
    ask(key, { type: 'refresh' }, shell);
    expect(view(key)).toMatchObject({ refreshing: true, stale: false });
    expect(view(key).outline).toBe(old.outline);
    expect(view(key).schemas).toBe(old.schemas);
    expect(view(key).details.size).toBe(1);
    const fresh = { ...outline, database: 'moved' };
    fake.log.outline[1].resolve({
      outline: fresh,
      contents: new Map([[schemaKey('public'), contentsOf([['table', [table('public', 'new_one')]]])]]),
    });
    await flush();
    expect(view(key).outline).toEqual(ready(fresh));
    expect(view(key).refreshing).toBe(false);
    expect(view(key).details.size).toBe(0);
    expect(view(key).schemas.size).toBe(1);
  });

  test('stops what is under way, and a late answer of before does not write into the new tree', async () => {
    const key = await loaded();
    ask(key, { type: 'details', ref: ref('b') }, shell);
    ask(key, { type: 'refresh' }, shell);
    expect(fake.log.details[1].cancel).toHaveBeenCalled();
    fake.log.outline[1].resolve(answer());
    await flush();
    fake.log.details[1].resolve([detail(9)]);
    await flush();
    expect(view(key).details.size).toBe(0);
  });

  test('a refresh that is cancelled leaves what was shown, one that fails says so', async () => {
    const key = await loaded();
    const old = view(key).outline;
    ask(key, { type: 'refresh' }, shell);
    ask(key, { type: 'cancel', lane: 'outline' }, shell);
    expect(view(key)).toMatchObject({ refreshing: false, outline: old });
    ask(key, { type: 'refresh' }, shell);
    fake.log.outline[2].reject(failure('LOGIN', 'refused'));
    await flush();
    expect(view(key).outline).toMatchObject({ status: 'failed', failure: { code: 'LOGIN' } });
    expect(view(key).refreshing).toBe(false);
  });

  test('a refresh asked again while one runs starts one more and drops the first', async () => {
    const key = await loaded();
    ask(key, { type: 'refresh' }, shell);
    ask(key, { type: 'refresh' }, shell);
    expect(fake.log.outline).toHaveLength(3);
    expect(fake.log.outline[1].cancel).toHaveBeenCalled();
    fake.log.outline[1].resolve(answer(['public']));
    await flush();
    expect(view(key).refreshing).toBe(true);
    fake.log.outline[2].resolve(answer());
    await flush();
    expect(view(key).refreshing).toBe(false);
    expect(view(key).schemas.size).toBe(2);
  });

  test('a target whose outline never loaded refreshes by loading it', async () => {
    const key = open();
    ask(key, { type: 'refresh' }, shell);
    expect(view(key).outline.status).toBe('loading');
    fake.log.outline[0].resolve(answer());
    await flush();
    expect(view(key).outline.status).toBe('ready');
  });
});

describe('stale', () => {
  test('is marked only on a catalog that was read, and only once', async () => {
    const key = open();
    markStale(key);
    expect(view(key).stale).toBe(false);
    ask(key, { type: 'outline' }, shell);
    markStale(key);
    expect(view(key).stale).toBe(false);
    fake.log.outline[0].resolve(answer());
    await flush();
    const heard = jest.fn();
    subscribe(key, heard);
    markStale(key);
    markStale(key);
    expect(view(key).stale).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    markStale('cat:unknown');
    markStale(null);
  });
});

describe('what outlives a tab', () => {
  test('a call goes on after its tab is gone, and the next tab finds the answer', async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    release();
    release();
    expect(fake.log.outline[0].cancel).not.toHaveBeenCalled();
    const again = acquire(targetOf('a'), 'p1');
    expect(view(key).outline.status).toBe('loading');
    fake.log.outline[0].resolve(answer());
    await flush();
    expect(view(key).outline.status).toBe('ready');
    again();
  });

  test('the unheld catalogs kept are the KEEP_UNHELD most recent; the others are cancelled and gone', async () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => {
      const key = open(name);
      ask(key, { type: 'outline' }, shell);
      release();
      return key;
    });
    const gone = keys.slice(0, 6 - KEEP_UNHELD);
    gone.forEach((key, i) => {
      expect(view(key)).toBeNull();
      expect(fake.log.outline[i].cancel).toHaveBeenCalled();
    });
    keys.slice(6 - KEEP_UNHELD).forEach(key => expect(view(key)).not.toBeNull());
    const frozen = view(keys[5]);
    fake.log.outline[0].resolve(answer());
    await flush();
    expect(view(keys[5])).toBe(frozen);
  });

  test('a catalog a tab holds is never evicted, and acquiring renews its place', () => {
    const held = open('held');
    ['a', 'b', 'c', 'd', 'e', 'f'].forEach((name) => {
      open(name);
      release();
    });
    expect(view(held)).not.toBeNull();
    const first = open('a');
    release();
    ['g', 'h'].forEach((name) => {
      open(name);
      release();
    });
    expect(view(first)).not.toBeNull();
  });

  test('the catalogs of another project go as soon as nobody holds them', () => {
    const mine = open('a', 'p1');
    const keep = acquire(targetOf('b'), 'p1');
    release();
    const other = acquire(targetOf('x'), 'p2');
    expect(view(mine)).toBeNull();
    expect(view('cat:b')).not.toBeNull();
    keep();
    expect(view('cat:b')).toBeNull();
    expect(view('cat:x')).not.toBeNull();
    other();
  });

  test('what was asked of an entry that is gone is ignored', () => {
    expect(() => ask('cat:none', { type: 'outline' }, shell)).not.toThrow();
    expect(subscribe('cat:none', jest.fn())).toEqual(expect.any(Function));
    expect(view('cat:none')).toBeNull();
  });
});

describe('what the sidebar may count on', () => {
  test('objects of the outline can be found again by their id in the details', async () => {
    const key = open();
    ask(key, { type: 'outline' }, shell);
    fake.log.outline[0].resolve(answer());
    await flush();
    const object = objectOf('table', 'public', 'orders');
    ask(key, { type: 'details', ref: object.ref }, shell);
    fake.log.details[0].resolve([detail(1)]);
    await flush();
    expect(view(key).details.get(object.id)).toEqual(detail(1));
  });
});
