import { objectId, ready } from '../src/lib/sqlconsole/catalog/model';
import {
  asksOf, initialExpanded, keyMove, nodeId, visibleRows,
} from '../src/lib/sqlconsole/catalog/rows';
import {
  contentsOf, failedLoad, failure, objectOf, outlineOf, refOf, table, viewObject, viewOf,
} from './sqlconsole_catalog_fixtures';

const column = (name, type = 'int', extra = {}) => ({
  name, type, nullable: true, key: null, comment: '', ...extra,
});
const orders = table('public', 'orders', 'rows of orders');
const items = table('public', 'order_items');
const trigger = objectOf('trigger', 'public', 'trg_orders', '', { parent: 'orders' });
const outline = outlineOf({ dialect: 'postgresql', schemas: ['public', 'sales'], database: 'shop' });
const pub = (more = {}) => contentsOf([
  ['table', [orders, items]],
  ['view', [viewObject('public', 'v_totals')]],
  ['procedure', []],
  ['trigger', [trigger]],
], more);

const open = (...ids) => new Set(ids);
const idOfGroup = (schema, kind) => nodeId({ type: 'group', schema, kind });
const idOfSchema = schema => nodeId({ type: 'schema', schema });
const folder = (object, name) => nodeId({ type: 'folder', owner: object.ref, folder: name });
const labels = rows => rows.map(r => [r.level, r.labelId || r.label || r.node.note.state]);
const view = (contents, more) => viewOf(outline, contents, more);

describe('ids', () => {
  test('are one string for each thing, and never the same for two things', () => {
    const ref = orders.ref;
    const nodes = [
      { type: 'database' },
      { type: 'schema', schema: 'public' },
      { type: 'schema', schema: null },
      { type: 'group', schema: 'public', kind: 'table' },
      { type: 'group', schema: 'public', kind: 'view' },
      { type: 'object', object: orders },
      { type: 'object', object: table('sales', 'orders') },
      { type: 'object', object: trigger },
      { type: 'object', object: trigger, under: folder(orders, 'triggers') },
      { type: 'folder', owner: ref, folder: 'columns' },
      { type: 'folder', owner: ref, folder: 'indexes' },
      { type: 'column', owner: ref, column: column('orders') },
      { type: 'index', owner: ref, index: { name: 'orders', unique: true, columns: ['id'] } },
      { type: 'key', owner: ref, key: { name: 'orders', type: 'primary', columns: ['id'], references: null } },
      { type: 'key', owner: ref, key: { name: 'orders', type: 'foreign', columns: ['id'], references: null } },
      { type: 'note', owner: 'db', note: { state: 'empty' } },
      { type: 'note', owner: idOfGroup('public', 'table'), note: { state: 'empty' } },
    ];
    const ids = nodes.map(nodeId);
    expect(new Set(ids).size).toBe(nodes.length);
    expect(nodeId(nodes[5])).toBe(objectId(ref));
    expect(nodeId({ type: 'column', owner: ref, column: column('orders') })).toBe(ids[11]);
  });
});

describe('what is open at the start', () => {
  test('the database, the schema the connection works in, and its tables', () => {
    expect(initialExpanded(outline)).toEqual(open(
      'db', idOfSchema('public'), idOfGroup('public', 'table')));
    expect(initialExpanded(outlineOf({ schemas: ['a', 'b'], current: 'b' }))).toEqual(open(
      'db', idOfSchema('b'), idOfGroup('b', 'table')));
  });

  test('without a schema level the tables stand under the database', () => {
    const mysql = outlineOf({ dialect: 'mysql', schemas: null });
    expect(initialExpanded(mysql)).toEqual(open('db', idOfGroup(null, 'table')));
  });

  test('the first schema when none is the current one', () => {
    const none = outlineOf({ schemas: ['a', 'b'], current: 'zzz' });
    expect(initialExpanded(none)).toEqual(open('db', idOfSchema('a'), idOfGroup('a', 'table')));
  });
});

describe('the database row and what is not ready', () => {
  test('an outline not read is one loading row that asks for it', () => {
    const idle = { ...view([]), outline: { status: 'idle' } };
    const rows = visibleRows({ view: idle, expanded: open('db'), query: '' });
    expect(labels(rows)).toEqual([[0, 'sales'], [1, 'loading']]);
    expect(rows[1].node.note).toEqual({ state: 'loading', ask: { type: 'outline' }, cancel: 'outline' });
    expect(asksOf(rows)).toEqual([{ type: 'outline' }]);
  });

  test('an outline that failed says why and carries the request that starts it again', () => {
    const broken = { ...view([]), outline: failedLoad('LOGIN', 'wrong password') };
    const rows = visibleRows({ view: broken, expanded: open('db'), query: '' });
    expect(rows[1].node.note).toEqual({
      state: 'failed',
      failure: failure('LOGIN', 'wrong password'),
      retry: { type: 'retry', request: { type: 'outline' } },
    });
    expect(asksOf(rows)).toEqual([]);
  });

  test('a database row closed is the whole tree, and it is named as the server names it', () => {
    const rows = visibleRows({ view: view([['public', pub()]]), expanded: open(), query: '' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ label: 'shop', expandable: true, expanded: false });
    const sqlite = { ...view([]), outline: ready({ ...outline, database: '' }) };
    expect(visibleRows({ view: sqlite, expanded: open(), query: '' })[0].label).toBe('sales');
    const loading = { ...view([]), outline: { status: 'loading' } };
    expect(visibleRows({ view: loading, expanded: open(), query: '' })[0].label).toBe('sales');
  });
});

describe('schemas and groups', () => {
  const expanded = initialExpanded(outline);

  test('a closed group is one row with its count, the working schema is open and the others are not', () => {
    const rows = visibleRows({ view: view([['public', pub()]]), expanded, query: '' });
    expect(labels(rows).slice(0, 3)).toEqual([[0, 'shop'], [1, 'public'], [2, 'sqlConsole.catalog.kind.table']]);
    const groups = rows.filter(r => r.node.type === 'group');
    expect(groups.map(r => [r.node.kind, r.count, r.expanded])).toEqual([
      ['table', '2', true], ['view', '1', false], ['procedure', '0', false], ['trigger', '1', false],
    ]);
    expect(rows.find(r => r.label === 'sales' && r.level === 1)).toMatchObject({ expanded: false });
    expect(rows.filter(r => r.node.type === 'object').map(r => r.label)).toEqual(['orders', 'order_items']);
    expect(rows.every(r => r.id)).toBe(true);
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
  });

  test('a group of 10 000 that is closed costs one row, and open it is its rows', () => {
    const many = contentsOf([['table', Array.from({ length: 10000 }, (v, i) => table('public', `t${i}`))]]);
    const closed = visibleRows({
      view: view([['public', many]]), expanded: open('db', idOfSchema('public')), query: '',
    });
    expect(closed).toHaveLength(4);
    const started = Date.now();
    const opened = visibleRows({ view: view([['public', many]]), expanded, query: '' });
    expect(opened).toHaveLength(4 + 10000);
    expect(Date.now() - started).toBeLessThan(500);
  });

  test('a schema that is open but not loaded is a loading row asking for it; its failure carries its retry', () => {
    const open2 = new Set([...expanded, idOfSchema('sales')]);
    const rows = visibleRows({ view: view([['public', pub()]]), expanded: open2, query: '' });
    const after = rows[rows.findIndex(r => r.label === 'sales' && r.level === 1) + 1];
    expect(after.node.note).toMatchObject({ state: 'loading', ask: { type: 'schema', schema: 'sales' } });
    expect(asksOf(rows)).toEqual([{ type: 'schema', schema: 'sales' }]);
    const failing = view([['public', pub()]]);
    failing.schemas.set('s\u0000sales', failedLoad('DENIED', 'no'));
    const again = visibleRows({ view: failing, expanded: open2, query: '' });
    const note = again[again.findIndex(r => r.label === 'sales' && r.level === 1) + 1].node.note;
    expect(note.retry).toEqual({ type: 'retry', request: { type: 'schema', schema: 'sales' } });
  });

  test('with no schema level the groups stand under the database', () => {
    const mysql = outlineOf({ dialect: 'mysql', schemas: null });
    const rows = visibleRows({
      view: viewOf(mysql, [[null, contentsOf([['table', [table(null, 'orders')]]])]]),
      expanded: initialExpanded(mysql),
      query: '',
    });
    expect(labels(rows)).toEqual([
      [0, 'sales'], [1, 'sqlConsole.catalog.kind.table'], [2, 'orders']]);
  });

  test('a group that could not be read is a mark, and opened it says why and refreshes', () => {
    const broken = contentsOf([['table', [orders]], ['view', { failure: failure('DENIED', 'no rights') }]]);
    const closed = visibleRows({ view: view([['public', broken]]), expanded, query: '' });
    const group = closed.find(r => r.node.kind === 'view');
    expect(group).toMatchObject({ count: '!', expandable: true, expanded: false });
    const id = idOfGroup('public', 'view');
    const opened = visibleRows({ view: view([['public', broken]]), expanded: new Set([...expanded, id]), query: '' });
    const note = opened[opened.findIndex(r => r.id === id) + 1].node.note;
    expect(note).toEqual({
      state: 'failed', failure: failure('DENIED', 'no rights'), retry: { type: 'refresh' },
    });
  });

  test('an empty group says so when opened, and a group cut at the budget says how many it shows', () => {
    const cut = contentsOf([['table', []], ['view', [viewObject('public', 'v')]]]);
    cut.groups[1].state.truncated = true;
    const both = new Set([...expanded, idOfGroup('public', 'view')]);
    const rows = visibleRows({ view: view([['public', cut]]), expanded: both, query: '' });
    const states = rows.filter(r => r.node.type === 'note').map(r => r.node.note);
    expect(states).toEqual([{ state: 'empty' }, { state: 'truncated', shown: 1 }]);
  });
});

describe('a search', () => {
  const expanded = initialExpanded(outline);
  const sales = contentsOf([['table', [table('sales', 'Orders_Archive'), table('sales', 'customers')]]]);
  const both = () => view([['public', pub()], ['sales', sales]]);

  test('filters the loaded objects as typed, opens the groups that match, and counts hits of all', () => {
    const rows = visibleRows({ view: both(), expanded: open('db'), query: 'ORD' });
    expect(labels(rows)).toEqual([
      [0, 'shop'],
      [1, 'public'], [2, 'sqlConsole.catalog.kind.table'], [3, 'orders'], [3, 'order_items'],
      [2, 'sqlConsole.catalog.kind.trigger'], [3, 'trg_orders'],
      [1, 'sales'], [2, 'sqlConsole.catalog.kind.table'], [3, 'Orders_Archive'],
    ]);
    expect(rows.filter(r => r.node.type === 'group').map(r => r.count)).toEqual(['2/2', '1/1', '1/2']);
    expect(rows[3].match).toEqual([0, 3]);
    expect(rows[9].match).toEqual([0, 3]);
  });

  test('never writes the open set: clearing it gives back the tree as it was', () => {
    const state = open('db', idOfSchema('public'));
    const before = visibleRows({ view: both(), expanded: state, query: '' });
    visibleRows({ view: both(), expanded: state, query: 'ord' });
    expect([...state]).toEqual(['db', idOfSchema('public')]);
    expect(visibleRows({ view: both(), expanded: state, query: '  ' })).toEqual(before);
  });

  test('a group or a schema with no hit is left out', () => {
    const rows = visibleRows({ view: both(), expanded, query: 'customers' });
    expect(labels(rows)).toEqual([
      [0, 'shop'], [1, 'sales'], [2, 'sqlConsole.catalog.kind.table'], [3, 'customers']]);
  });

  test('a schema not loaded is not searched, and says so; the search asks for nothing', () => {
    const rows = visibleRows({ view: view([['public', pub()]]), expanded, query: 'zzz' });
    expect(labels(rows)).toEqual([[0, 'shop'], [1, 'sales'], [2, 'unsearched']]);
    expect(asksOf(rows)).toEqual([]);
  });

  test('a search finds a name whose lower case is not as long as it', () => {
    const odd = contentsOf([['table', [table('public', 'İstanbul')]]]);
    const rows = visibleRows({ view: view([['public', odd]]), expanded, query: 'stan' });
    expect(rows.find(r => r.node.type === 'object')).toMatchObject({ label: 'İstanbul', match: undefined });
  });

  test('10 000 objects are searched without a pause', () => {
    const many = contentsOf([['table', Array.from({ length: 10000 }, (v, i) => table('public', `table_${i}`))]]);
    const started = Date.now();
    const rows = visibleRows({ view: view([['public', many]]), expanded, query: 'table_99' });
    expect(Date.now() - started).toBeLessThan(250);
    expect(rows.filter(r => r.node.type === 'object')).toHaveLength(111);
  });
});

describe('an opened table or view', () => {
  const withOpen = (object, ...more) => new Set([...initialExpanded(outline), object.id, ...more]);
  const cols = [column('id', 'int', { key: 'primary', nullable: false }), column('note', 'varchar(40)')];
  const tableDetails = {
    kind: 'table',
    columns: [...cols, column('extra')],
    indexes: [{ name: 'ix_note', unique: true, columns: ['note'] }],
    keys: [
      { name: 'pk', type: 'primary', columns: ['id'], references: null },
      {
        name: 'fk', type: 'foreign', columns: ['cid'], references: { table: refOf('table', 'public', 'customers'), columns: ['id'] },
      },
    ],
  };
  const rowsOf = (contents, expanded, details = []) => visibleRows({
    view: view([['public', contents]], { details: new Map(details) }), expanded, query: '',
  });
  const under = (rows, object) => rows.slice(rows.findIndex(r => r.id === object.id) + 1)
    .filter(r => r.level > rows.find(x => x.id === object.id).level);

  test('shows its folders, and a folder is opened by the user', () => {
    const rows = rowsOf(pub(), withOpen(orders));
    expect(labels(under(rows, orders)).filter(([level]) => level === 4)).toEqual([
      [4, 'sqlConsole.catalog.folder.columns'], [4, 'sqlConsole.catalog.folder.indexes'],
      [4, 'sqlConsole.catalog.folder.keys'], [4, 'sqlConsole.catalog.folder.triggers'],
    ]);
    expect(asksOf(rows)).toEqual([]);
  });

  test('a view has its columns only, and a dialect without triggers has no trigger folder', () => {
    const v = viewObject('public', 'v_totals');
    const viewRows = rowsOf(pub(), new Set([...initialExpanded(outline), idOfGroup('public', 'view'), v.id]));
    expect(under(viewRows, v).map(r => r.labelId)).toEqual(['sqlConsole.catalog.folder.columns']);
    const mssql = outlineOf({ dialect: 'mssql', kinds: ['table', 'view', 'procedure'] });
    const rows = visibleRows({
      view: viewOf(mssql, [['public', pub()]]), expanded: new Set([...initialExpanded(mssql), orders.id]), query: '',
    });
    expect(under(rows, orders).map(r => r.labelId)).not.toContain('sqlConsole.catalog.folder.triggers');
  });

  test('its columns come with the outline and cost no call', () => {
    const contents = pub({ columns: new Map([[orders.id, cols]]) });
    const rows = rowsOf(contents, withOpen(orders, folder(orders, 'columns')));
    const shown = under(rows, orders).filter(r => r.node.type === 'column');
    expect(shown.map(r => [r.label, r.detail, r.flags])).toEqual([
      ['id', 'int', ['notNull']], ['note', 'varchar(40)', []],
    ]);
    expect(asksOf(rows)).toEqual([]);
  });

  test('without columns in the outline a loading row asks for the details; the answer replaces them', () => {
    const request = { type: 'details', ref: orders.ref };
    const wait = rowsOf(pub(), withOpen(orders, folder(orders, 'columns')));
    expect(asksOf(wait)).toEqual([request]);
    expect(wait.find(r => r.node.type === 'note' && r.node.note.state === 'loading').node.note.cancel)
      .toBe('details');
    const loading = rowsOf(pub(), withOpen(orders, folder(orders, 'columns')), [[orders.id, { status: 'loading' }]]);
    expect(asksOf(loading)).toEqual([request]);
    const done = rowsOf(pub({ columns: new Map([[orders.id, cols]]) }), withOpen(orders, folder(orders, 'columns')), [[orders.id, ready(tableDetails)]]);
    expect(under(done, orders).filter(r => r.node.type === 'column').map(r => r.label)).toEqual(['id', 'note', 'extra']);
    expect(asksOf(done)).toEqual([]);
  });

  test('a failure of the details is a note with its retry; indexes and keys wait for them', () => {
    const rows = rowsOf(pub(), withOpen(orders, folder(orders, 'indexes')), [[orders.id, failedLoad('GONE', 'dropped')]]);
    const note = under(rows, orders).find(r => r.node.type === 'note').node.note;
    expect(note).toMatchObject({
      state: 'failed', failure: failure('GONE', 'dropped'), retry: { type: 'retry', request: { type: 'details', ref: orders.ref } },
    });
    const waiting = rowsOf(pub(), withOpen(orders, folder(orders, 'keys')));
    expect(asksOf(waiting)).toEqual([{ type: 'details', ref: orders.ref }]);
  });

  test('indexes and keys are rows once the details are there, and say what they hold', () => {
    const expanded = withOpen(orders, folder(orders, 'indexes'), folder(orders, 'keys'));
    const rows = rowsOf(pub(), expanded, [[orders.id, ready(tableDetails)]]);
    const shown = under(rows, orders).filter(r => ['index', 'key'].includes(r.node.type));
    expect(shown.map(r => [r.node.type, r.label, r.detail, r.flags])).toEqual([
      ['index', 'ix_note', 'note', ['unique']],
      ['key', 'pk', 'id', undefined],
      ['key', 'fk', 'cid → customers (id)', undefined],
    ]);
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
  });

  test('a foreign key into another schema, or another database of MySQL, says which', () => {
    const away = {
      ...tableDetails,
      keys: [{
        name: 'fk_far', type: 'foreign', columns: ['pid'], references: { table: refOf('table', 'archive', 'parent'), columns: ['id'] },
      }],
    };
    const rows = rowsOf(pub(), withOpen(orders, folder(orders, 'keys')), [[orders.id, ready(away)]]);
    expect(under(rows, orders).find(r => r.node.type === 'key').detail).toBe('pid → archive.parent (id)');
  });

  test('a key the database gave no name is called by what it is, in words', () => {
    // SQLite names no foreign key
    const unnamed = { ...tableDetails, keys: [{ ...tableDetails.keys[1], name: '' }] };
    const rows = rowsOf(pub(), withOpen(orders, folder(orders, 'keys')), [[orders.id, ready(unnamed)]]);
    const [key] = under(rows, orders).filter(r => r.node.type === 'key');
    expect([key.label, key.labelId]).toEqual(['', 'sqlConsole.catalog.key.foreign']);
  });

  test('a folder with nothing in it says so', () => {
    const empty = { kind: 'table', columns: [], indexes: [], keys: [] };
    const rows = rowsOf(pub(), withOpen(orders, folder(orders, 'indexes')), [[orders.id, ready(empty)]]);
    expect(under(rows, orders).find(r => r.node.type === 'note').node.note).toEqual({ state: 'empty' });
  });

  test('its triggers are a lookup in the schema: no call, and a row of their own beside the group\'s', () => {
    const contents = pub({ triggersOf: new Map([['orders', [trigger]]]) });
    const rows = rowsOf(contents, withOpen(orders, folder(orders, 'triggers'), idOfGroup('public', 'trigger')));
    const found = rows.filter(r => r.node.type === 'object' && r.node.object === trigger);
    expect(found).toHaveLength(2);
    expect(found[0].id).not.toBe(found[1].id);
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
    expect(asksOf(rows)).toEqual([]);
  });
});

describe('what the rows ask for', () => {
  test('a tree nobody opened asks for nothing once the outline is in', () => {
    const rows = visibleRows({ view: view([['public', pub()]]), expanded: open('db'), query: '' });
    expect(asksOf(rows)).toEqual([]);
    const working = visibleRows({
      view: view([['public', pub()]]), expanded: initialExpanded(outline), query: '',
    });
    expect(asksOf(working)).toEqual([]);
  });
});

describe('keys', () => {
  // 0 shop - | 1 public - | 2 tables - | 3 orders - | 4 columns - | 5 loading note |
  // 6 indexes + | 7 keys + | 8 triggers + | 9 order_items + | 10 views + | 11 procedures + |
  // 12 triggers + | 13 sales +
  const rows = visibleRows({
    view: view([['public', pub()]]),
    expanded: new Set([...initialExpanded(outline), orders.id, folder(orders, 'columns')]),
    query: '',
  });
  const from = (at, key, page = 5) => keyMove(rows, rows[at].id, key, page);
  const to = at => ({ select: rows[at].id, toggle: null });
  const toggle = at => ({ select: null, toggle: rows[at].id });
  const stay = { select: null, toggle: null };

  test('up and down, home and end stop at the ends', () => {
    expect(from(1, 'ArrowDown')).toEqual(to(2));
    expect(from(1, 'ArrowUp')).toEqual(to(0));
    expect(from(0, 'ArrowUp')).toEqual(to(0));
    expect(from(13, 'ArrowDown')).toEqual(to(13));
    expect(from(5, 'Home')).toEqual(to(0));
    expect(from(5, 'End')).toEqual(to(13));
  });

  test('page keys move a page less one', () => {
    expect(from(1, 'PageDown', 4)).toEqual(to(4));
    expect(from(12, 'PageUp', 4)).toEqual(to(9));
    expect(from(12, 'PageDown', 40)).toEqual(to(13));
    expect(from(2, 'PageUp', 40)).toEqual(to(0));
  });

  test('right opens a closed row, then goes to its first child; it does nothing on a row without any', () => {
    expect(from(6, 'ArrowRight')).toEqual(toggle(6));
    expect(from(3, 'ArrowRight')).toEqual(to(4));
    expect(from(5, 'ArrowRight')).toEqual(stay);
  });

  test('left closes an open row, then goes to its parent', () => {
    expect(from(3, 'ArrowLeft')).toEqual(toggle(3));
    expect(from(6, 'ArrowLeft')).toEqual(to(3));
    expect(from(5, 'ArrowLeft')).toEqual(to(4));
    expect(from(13, 'ArrowLeft')).toEqual(to(0));
    expect(from(0, 'ArrowLeft')).toEqual(toggle(0));
  });

  test('with nothing selected the first row is, and with no rows or another key nothing moves', () => {
    expect(keyMove(rows, null, 'ArrowDown', 5)).toEqual(to(0));
    expect(keyMove(rows, 'gone', 'End', 5)).toEqual(to(13));
    expect(keyMove([], null, 'ArrowDown', 5)).toEqual(stay);
    expect(from(0, 'x')).toEqual(stay);
  });
});
