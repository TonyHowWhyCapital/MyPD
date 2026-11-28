import { ready, schemaKey } from '../src/lib/sqlconsole/catalog/model';
import {
  KEEP_UNHELD, acquire, ask, resetCatalogs, setCalls, subscribe, view,
} from '../src/lib/sqlconsole/catalog/store';
import {
  contentsOf, fakeCalls, flush, objectOf, outlineOf, shell, table, targetOf,
} from './sqlconsole_catalog_fixtures';

const outline = outlineOf({ dialect: 'postgresql', schemas: ['public', 'sales'] });
const answer = (names = ['public', 'sales'], more = {}) => ({
  outline,
  contents: new Map(names.map(name => [schemaKey(name), contentsOf([['table', [table(name, 'orders')]]])])),
  ...more,
});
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
    // not at once: see the remount below
    keys.forEach(key => expect(view(key)).not.toBeNull());
    await flush();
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

  test('a catalog a tab holds is never evicted, and acquiring renews its place', async () => {
    const held = open('held');
    ['a', 'b', 'c', 'd', 'e', 'f'].forEach((name) => {
      open(name);
      release();
    });
    await flush();
    expect(view(held)).not.toBeNull();
    const first = open('a');
    release();
    ['g', 'h'].forEach((name) => {
      open(name);
      release();
    });
    await flush();
    expect(view(first)).not.toBeNull();
  });

  test('a project refresh lets go of every tab and takes them again: more catalogs than are kept unheld all stay', async () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const held = names.map((name) => {
      const key = open(name);
      ask(key, { type: 'outline' }, shell);
      return release;
    });
    fake.log.outline.forEach(call => call.resolve(answer()));
    await flush();
    // one commit of React: every cleanup, then every new hold
    held.forEach(free => free());
    const again = names.map(name => acquire(targetOf(name), 'p1'));
    await flush();
    names.forEach(name => expect(view(`cat:${name}`).outline.status).toBe('ready'));
    again.forEach(free => free());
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

