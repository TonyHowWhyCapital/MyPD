import { readCatalog } from '../src/lib/testdata/db';
import {
  COLUMNS_UP_TO, MAX_COLUMNS, MAX_OBJECTS, detailsCall, failureOf, outlineCall, parseOutline, scrub,
  sourceCall,
} from '../src/lib/sqlconsole/catalog/read';
import { catalogTarget } from '../src/lib/sqlconsole/catalog/target';
import { NOT_OFFERED, objectId, schemaKey } from '../src/lib/sqlconsole/catalog/model';

jest.mock('../src/lib/testdata/db', () => ({ readCatalog: jest.fn() }));

const wire = (more = {}) => ({
  dialect: 'postgresql',
  database: 'sales',
  currentSchema: 'public',
  style: { fold: 'lower', quote: '"' },
  kinds: ['table', 'view', 'trigger'],
  schemas: [
    { name: 'public', current: true, listed: true },
    { name: 'billing', current: false, listed: false },
  ],
  objects: [],
  failures: [],
  truncated: [],
  columns: [{ schemaIndex: 0, status: 'ok' }],
  cols: [],
  ...more,
});
const contentsOf = (answer, schema = 'public') => answer.contents.get(schemaKey(schema));
const group = (answer, kind, schema) => contentsOf(answer, schema).groups.find(g => g.kind === kind);
const namesOf = (answer, kind, schema) => group(answer, kind, schema).state.objects.map(o => o.ref.name);

describe('parseOutline: the frame', () => {
  it('reads the frame into the model types', () => {
    const { outline } = parseOutline(wire());
    expect(outline).toEqual({
      dialect: 'postgresql',
      database: 'sales',
      currentSchema: 'public',
      style: { dialect: 'postgresql', fold: 'lower', quote: '"' },
      kinds: ['table', 'view', 'trigger'],
      schemas: [{ name: 'public', current: true }, { name: 'billing', current: false }],
    });
  });

  it('holds contents for the schemas that were listed, and for no other', () => {
    const answer = parseOutline(wire());
    expect([...answer.contents.keys()]).toEqual([schemaKey('public')]);
  });

  it('keeps the kinds in the order of the tree whatever order Java wrote, and drops a kind it does not know', () => {
    const answer = parseOutline(wire({ kinds: ['trigger', 'rule', 'view', 'table'] }));
    expect(answer.outline.kinds).toEqual(['table', 'view', 'trigger']);
    expect(contentsOf(answer).groups.map(g => g.kind)).toEqual(['table', 'view', 'trigger']);
  });

  it('turns an unknown dialect into generic and a wrong style into the plain one', () => {
    const { outline } = parseOutline(wire({ dialect: 'db2', style: { fold: 'sideways', quote: '<' } }));
    expect(outline.dialect).toBe('generic');
    expect(outline.style).toEqual({ dialect: 'generic', fold: 'none', quote: '"' });
  });

  it('marks at most one schema as current', () => {
    const { outline } = parseOutline(wire({
      schemas: [{ name: 'a', current: true, listed: true }, { name: 'b', current: true, listed: true }],
    }));
    expect(outline.schemas.map(s => s.current)).toEqual([true, false]);
  });

  it('keeps the one unnamed schema of a database without a schema level', () => {
    const answer = parseOutline(wire({
      dialect: 'mysql',
currentSchema: null,
schemas: [{ name: null, current: true, listed: true }],
      objects: [[0, 'table', 'orders', null, '', null]],
    }));
    expect(answer.outline.schemas).toEqual([{ name: null, current: true }]);
    expect(namesOf(answer, 'table', null)).toEqual(['orders']);
  });

  it.each([
    ['null', null],
    ['text', 'x'],
    ['a list', []],
  ])('fails with BAD_ANSWER when the body is %s', (name, body) => {
    expect(() => parseOutline(body)).toThrow(expect.objectContaining({ code: 'BAD_ANSWER' }));
  });

  it('fails with BAD_ANSWER when no schema can be shown', () => {
    expect(() => parseOutline(wire({ schemas: [] }))).toThrow(expect.objectContaining({ code: 'BAD_ANSWER' }));
    expect(() => parseOutline(wire({ schemas: [{ name: '', current: true }] })))
      .toThrow(expect.objectContaining({ code: 'BAD_ANSWER' }));
  });
});

describe('parseOutline: objects', () => {
  const rows = [
    [0, 'table', 'Zebra', null, 'last', null],
    [0, 'table', 'apple', null, 'first', null],
    [0, 'table', 'Apple', null, '', null],
    [0, 'view', 'v_all', null, '', null],
    [0, 'trigger', 'trg_a', null, '', 'apple'],
    [0, 'trigger', 'trg_b', null, '', 'apple'],
    [0, 'trigger', 'trg_c', null, '', 'Zebra'],
  ];
  const answer = parseOutline(wire({ objects: rows }));

  it('sorts by the name without case and then by the name as stored', () => {
    expect(namesOf(answer, 'table')).toEqual(['Apple', 'apple', 'Zebra']);
  });

  it('puts numbered names in the order of their numbers, as the editor\'s list does', () => {
    const numbered = ['G10', 'G2', 'g1', 'Gz', 'G_a'].map(name => [0, 'table', name, null, '', null]);
    expect(namesOf(parseOutline(wire({ objects: numbered })), 'table'))
      .toEqual(['G_a', 'g1', 'G2', 'G10', 'Gz']);
  });

  it('gives each object a ref made of parts, its id, its comment and its search key', () => {
    const [apple] = group(answer, 'table').state.objects;
    expect(apple).toEqual({
      ref: { kind: 'table', schema: 'public', name: 'Apple', parent: null, specific: null },
      id: objectId({ kind: 'table', schema: 'public', name: 'Apple', parent: null, specific: null }),
      comment: '',
      fold: 'apple',
    });
  });

  it('keeps Apple and apple as two objects: the ids tell them apart', () => {
    const ids = group(answer, 'table').state.objects.map(o => o.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('puts a trigger under the table it belongs to, and the table is a part of its ref', () => {
    const triggers = contentsOf(answer).triggersOf;
    expect([...triggers.keys()].sort()).toEqual(['Zebra', 'apple']);
    expect(triggers.get('apple').map(o => o.ref.name)).toEqual(['trg_a', 'trg_b']);
    expect(triggers.get('apple')[0].ref.parent).toBe('apple');
  });

  it('keeps the specific of a routine and drops it from anything else', () => {
    const a = parseOutline(wire({
      kinds: ['table', 'function'],
      objects: [
        [0, 'function', 'add', 'integer, integer', '', null],
        [0, 'function', 'add', 'numeric, numeric', '', null],
        [0, 'table', 'x', 'integer', '', 'not a parent'],
      ],
    }));
    const adds = group(a, 'function').state.objects;
    expect(adds.map(o => o.ref.specific)).toEqual(['integer, integer', 'numeric, numeric']);
    expect(adds[0].id).not.toBe(adds[1].id);
    expect(group(a, 'table').state.objects[0].ref).toMatchObject({ specific: null, parent: null });
  });

  it('cuts a comment at 256 characters', () => {
    const a = parseOutline(wire({ objects: [[0, 'table', 't', null, 'c'.repeat(1000), null]] }));
    expect(group(a, 'table').state.objects[0].comment).toHaveLength(256);
  });

  it('leaves out a name that is empty, 512 characters or longer, or holds a NUL', () => {
    const a = parseOutline(wire({
      objects: [
        [0, 'table', '', null, '', null],
        [0, 'table', 'n'.repeat(512), null, '', null],
        [0, 'table', 'bad\u0000name', null, '', null],
        [0, 'table', null, null, '', null],
        [0, 'table', 'n'.repeat(511), null, '', null],
      ],
    }));
    expect(namesOf(a, 'table')).toEqual(['n'.repeat(511)]);
  });

  it('leaves out an object of an unknown kind, of a schema that was not listed or that is nowhere', () => {
    const a = parseOutline(wire({
      objects: [
        [0, 'rule', 'r', null, '', null],
        [1, 'table', 'elsewhere', null, '', null],
        [7, 'table', 'nowhere', null, '', null],
        ['0', 'table', 'text index', null, '', null],
        'not a row',
        [0, 'table', 'kept', null, '', null],
      ],
    }));
    expect(namesOf(a, 'table')).toEqual(['kept']);
  });

  it('says a group was cut at the object budget', () => {
    const a = parseOutline(wire({
      objects: [[0, 'table', 't', null, '', null]], truncated: [[0, 'table']],
    }));
    expect(group(a, 'table').state).toMatchObject({ status: 'ready', truncated: true });
    expect(group(a, 'view').state).toMatchObject({ status: 'ready', truncated: false, objects: [] });
  });

  it('is frozen from the top to the objects', () => {
    expect(Object.isFrozen(answer.outline)).toBe(true);
    expect(Object.isFrozen(contentsOf(answer))).toBe(true);
    expect(Object.isFrozen(group(answer, 'table').state.objects)).toBe(true);
    expect(Object.isFrozen(group(answer, 'table').state.objects[0].ref)).toBe(true);
  });
});

describe('parseOutline: a kind that could not be read', () => {
  const answer = parseOutline(wire({
    objects: [[0, 'table', 't', null, '', null], [0, 'view', 'stale', null, '', null]],
    failures: [{
      schemaIndex: 0, kind: 'view', code: 'PERMISSION_DENIED', message: 'denied for jdbc:postgresql://h/db',
    }],
  }));

  it('fails that kind alone: it lists no objects and the other kinds still list theirs', () => {
    expect(group(answer, 'view').state.status).toBe('failed');
    expect(group(answer, 'view').state).not.toHaveProperty('objects');
    expect(namesOf(answer, 'table')).toEqual(['t']);
  });

  it('keeps its code and scrubs its message', () => {
    expect(group(answer, 'view').state.failure).toEqual({
      code: 'PERMISSION_DENIED', message: 'denied for <jdbc url>',
    });
  });

  it('ignores a failure of a kind or a schema that is not there', () => {
    const a = parseOutline(wire({
      failures: [{ schemaIndex: 5, kind: 'view', code: 'X', message: '' }, { schemaIndex: 0, kind: 'rule', code: 'X', message: '' }],
    }));
    expect(group(a, 'view').state.status).toBe('ready');
  });
});

describe('parseOutline: columns', () => {
  const tableRef = { kind: 'table', schema: 'public', name: 'orders', parent: null, specific: null };
  const col = (name, more = []) => [name, 'integer', false, null, '', ...more];

  it('gives every table and view its columns by object id when the schema carried them', () => {
    const a = parseOutline(wire({
      objects: [[0, 'table', 'orders', null, '', null]],
      cols: [[0, 'table', 'orders', [['id', 'integer', false, 'primary', 'key'], ['note', 'text', true, null, null]]]],
    }));
    expect(contentsOf(a).columns.get(objectId(tableRef))).toEqual([
      { name: 'id', type: 'integer', nullable: false, key: 'primary', comment: 'key', computed: false },
      { name: 'note', type: 'text', nullable: true, key: null, comment: '', computed: false },
    ]);
  });

  it('has none when the outline left them out, or when reading them failed', () => {
    ['TOO_MANY_OBJECTS', 'TOO_MANY_COLUMNS', 'FAILED'].forEach((reason) => {
      const a = parseOutline(wire({
        columns: [{ schemaIndex: 0, status: 'left_out', reason }],
        cols: [[0, 'table', 'orders', [col('id')]]],
      }));
      expect(contentsOf(a).columns).toBeNull();
    });
  });

  it('has none when the answer says nothing about them', () => {
    expect(contentsOf(parseOutline(wire({ columns: undefined, cols: undefined }))).columns).toBeNull();
  });

  it('keeps a table without columns as an empty list, which is not the same as no entry', () => {
    const a = parseOutline(wire({ cols: [[0, 'table', 'orders', []]] }));
    expect(contentsOf(a).columns.get(objectId(tableRef))).toEqual([]);
  });

  it('leaves out a column without a name and an entry that is not of a table or view', () => {
    const a = parseOutline(wire({
      cols: [
        [0, 'table', 'orders', [col(''), col('ok'), 'text']],
        [0, 'function', 'f', [col('p')]],
        [1, 'table', 'elsewhere', [col('p')]],
      ],
    }));
    const map = contentsOf(a).columns;
    expect(map.size).toBe(1);
    expect(map.get(objectId(tableRef)).map(c => c.name)).toEqual(['ok']);
  });
});

describe('failureOf and scrub', () => {
  it('takes the code and the message of a rejection of the tool', () => {
    expect(failureOf(Object.assign(new Error('boom'), { code: 'LOGIN_FAILED' })))
      .toEqual({ code: 'LOGIN_FAILED', message: 'boom' });
  });

  it('calls what has no code TOOL_FAILED, whatever was thrown', () => {
    expect(failureOf(new Error('x')).code).toBe('TOOL_FAILED');
    expect(failureOf(undefined)).toEqual({ code: 'TOOL_FAILED', message: '' });
    expect(failureOf('plain text')).toEqual({ code: 'TOOL_FAILED', message: 'plain text' });
  });

  it('removes a jdbc url and a password from a message and cuts it at 2000 characters', () => {
    expect(scrub('cannot reach jdbc:sqlserver://h:1433;databaseName=x;password=hunter2 now'))
      .toBe('cannot reach <jdbc url> now');
    expect(scrub('Login failed, PWD = hunter2; user x')).toBe('Login failed, PWD=***; user x');
    // SQL Server writes a value with a space or a semicolon in braces
    expect(scrub('cannot reach jdbc:sqlserver://h;password={a b;c} now')).toBe('cannot reach <jdbc url> now');
    expect(scrub('bad password={a b;c}; next')).toBe('bad password=***; next');
    expect(scrub('a'.repeat(5000))).toHaveLength(2000);
  });
});

describe('the calls', () => {
  const conn = {
    defKey: 'pg1',
    properties: { driver_class_name: 'org.postgresql.Driver', url: 'jdbc:postgresql://h/db', username: 'u', password: 'pw-1234' },
  };
  const dataSource = { dbConn: [conn] };
  const shell = { getDataSource: () => dataSource, getConfig: () => ({ jvm: '-Xmx1m' }), projectFile: '/p.json' };
  const target = catalogTarget(dataSource, conn, 'other', '/p.json');
  let handle;
  beforeEach(() => {
    handle = { cancel: jest.fn(), done: null };
    readCatalog.mockReset();
    readCatalog.mockImplementation(() => {
      const promise = new Promise((res, rej) => { handle.done = { res, rej }; });
      return { promise, cancel: handle.cancel };
    });
  });

  it('asks the tool for an outline with the limits of this module and the target database', async () => {
    const call = outlineCall(shell, target, null);
    handle.done.res(wire());
    const answer = await call.promise;
    expect(answer.outline.dialect).toBe('postgresql');
    const [ds, config, used, options] = readCatalog.mock.calls[0];
    expect(ds).toBe(dataSource);
    expect(config).toEqual({ jvm: '-Xmx1m' });
    expect(used.properties.url).toBe('jdbc:postgresql://h/other');
    expect(options).toEqual({
      op: 'outline',
      schemas: null,
      maxObjects: MAX_OBJECTS,
      columnsUpTo: COLUMNS_UP_TO,
      maxColumns: MAX_COLUMNS,
      refuse: NOT_OFFERED,
    });
  });

  it('names the databases the tree is held back on in every call, for the tool to refuse', () => {
    const ref = { kind: 'table', schema: 'public', name: 't', parent: null, specific: null };
    outlineCall(shell, target, ['billing']);
    detailsCall(shell, target, [ref]);
    sourceCall(shell, target, ref);
    expect(readCatalog.mock.calls.map(c => c[3].refuse)).toEqual([NOT_OFFERED, NOT_OFFERED, NOT_OFFERED]);
    expect(NOT_OFFERED).toContain('oracle');
  });

  it('asks for the named schemas only', async () => {
    const call = outlineCall(shell, target, ['billing', null]);
    handle.done.res(wire());
    await call.promise;
    expect(readCatalog.mock.calls[0][3].schemas).toEqual(['billing', null]);
  });

  it('refuses with TARGET_CHANGED, before any JVM, when the connection was edited or deleted', async () => {
    const edited = { ...shell, getDataSource: () => ({ dbConn: [{ ...conn, properties: { ...conn.properties, username: 'v' } }] }) };
    await expect(outlineCall(edited, target, null).promise).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
    await expect(outlineCall({ ...shell, getDataSource: () => ({ dbConn: [] }) }, target, null).promise)
      .rejects.toMatchObject({ code: 'TARGET_CHANGED' });
    expect(readCatalog).not.toHaveBeenCalled();
  });

  it('rejects with a cleaned Failure, never with an Error', async () => {
    const call = outlineCall(shell, target, null);
    handle.done.rej(Object.assign(new Error('login for jdbc:postgresql://h/db failed'), { code: 'LOGIN_FAILED' }));
    const failure = await call.promise.catch(f => f);
    expect(failure).not.toBeInstanceOf(Error);
    expect(failure).toEqual({ code: 'LOGIN_FAILED', message: 'login for <jdbc url> failed' });
  });

  it('rejects with BAD_ANSWER when the tool answers something that is no outline', async () => {
    const call = outlineCall(shell, target, null);
    handle.done.res('nonsense');
    await expect(call.promise).rejects.toMatchObject({ code: 'BAD_ANSWER' });
  });

  it('rejects with CANCELLED after cancel(), and ends the tool', async () => {
    const call = outlineCall(shell, target, null);
    call.cancel();
    expect(handle.cancel).toHaveBeenCalledTimes(1);
    handle.done.rej(Object.assign(new Error('Cancelled'), { code: 'CANCELLED' }));
    await expect(call.promise).rejects.toEqual({ code: 'CANCELLED', message: 'Cancelled' });
  });

  it('rejects with CANCELLED even when the tool had just finished', async () => {
    const call = outlineCall(shell, target, null);
    call.cancel();
    handle.done.res(wire());
    await expect(call.promise).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});
