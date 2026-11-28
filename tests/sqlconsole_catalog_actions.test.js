import lodash from 'lodash';
import {
  ACTIONS, actionById, menuFor, primaryAction, targetOfNode,
} from '../src/lib/sqlconsole/catalog/actions';
import { firstRowsSql, nameOf } from '../src/lib/sqlconsole/catalog/statements';
import { KINDS } from '../src/lib/sqlconsole/catalog/kinds';
import lang from '../src/lang';
import {
  objectOf, outlineOf, STYLES, table, viewObject,
} from './sqlconsole_catalog_fixtures';

const pg = outlineOf({ dialect: 'postgresql', schemas: ['public', 'sales'] });
const column = { name: 'Id', type: 'int', nullable: false, key: 'primary', comment: '' };
const orders = table('sales', 'Orders');
const objectNode = object => ({ type: 'object', object });
const rowOf = node => ({ id: 'x', node, level: 0 });
const ctx = (outline = pg, idle = true) => ({ idle, outline });
const TARGETS = [...KINDS.map(k => k.id), 'column', 'schema', 'group', 'database'];
const rowFor = (target) => {
  const nodes = {
    column: { type: 'column', owner: orders.ref, column },
    schema: { type: 'schema', schema: 'sales' },
    group: { type: 'group', schema: 'sales', kind: 'table' },
    database: { type: 'database' },
  };
  return rowOf(nodes[target] || objectNode(objectOf(target, 'sales', 'thing')));
};

describe('the action table', () => {
  test('has at most one primary action for each target, and no id twice', () => {
    expect(new Set(ACTIONS.map(a => a.id)).size).toBe(ACTIONS.length);
    TARGETS.forEach((target) => {
      const primaries = ACTIONS.filter(a => (a.primary || []).includes(target));
      expect(primaries.length).toBeLessThanOrEqual(1);
      primaries.forEach(a => expect(a.kinds).toContain(target));
    });
  });

  test('gives every action an icon and a text in the language of the tab', () => {
    ACTIONS.forEach((action) => {
      expect(action.icon).toMatch(/^fa-/);
      expect(lodash.get(lang.zhTW, `sqlConsole.catalog.action.${action.id}`)).toEqual(expect.any(String));
      expect(lodash.get(lang.en, `sqlConsole.catalog.action.${action.id}`)).toEqual(expect.any(String));
    });
  });

  test('offers only what exists: a target of the table, and no action on anything else', () => {
    ACTIONS.forEach(action => action.kinds.forEach(kind => expect(TARGETS).toContain(kind)));
    ['folder', 'index', 'key', 'note'].forEach(type => expect(targetOfNode({ type })).toBeNull());
    expect(menuFor(rowOf({ type: 'folder', owner: orders.ref, folder: 'keys' }), ctx())).toEqual([]);
    expect(primaryAction(rowOf({ type: 'note' }))).toBeNull();
  });

  test('a table and a view show their first rows on a double click and Enter', () => {
    expect(primaryAction(rowFor('table')).id).toBe('firstRows');
    expect(primaryAction(rowFor('view')).id).toBe('firstRows');
    expect(primaryAction(rowFor('column')).id).toBe('insertName');
  });

  test('a schema, a group and the database open or close on a double click', () => {
    ['schema', 'group', 'database'].forEach(target => expect(primaryAction(rowFor(target))).toBeNull());
  });

  test('the menus, in order', () => {
    const keys = target => menuFor(rowFor(target), ctx()).map(item => item.key);
    expect(keys('table')).toEqual(['firstRows', 'insertName', 'copyName', 'refreshObject']);
    expect(keys('view')).toEqual(['firstRows', 'insertName', 'copyName', 'refreshObject']);
    expect(keys('column')).toEqual(['insertName', 'copyName']);
    ['schema', 'group', 'database'].forEach(target => expect(keys(target)).toEqual(['refresh']));
    menuFor(rowFor('table'), ctx()).forEach(item => expect(item.icon).toMatch(/^fa-/));
  });

  test('only the run is blocked while a run goes on, and the menu keeps its items, saying why', () => {
    const busy = ctx(pg, false);
    expect(menuFor(rowFor('table'), busy).map(i => [i.key, i.blocked])).toEqual([
      ['firstRows', 'busy'], ['insertName', null], ['copyName', null], ['refreshObject', null]]);
    expect(menuFor(rowFor('table'), ctx()).every(i => i.blocked === null)).toBe(true);
    ACTIONS.filter(a => a.id !== 'firstRows').forEach(a => expect(a.blocked(busy)).toBeNull());
    expect(actionById('firstRows').blocked(busy)).toBe('busy');
  });

  test('nothing in the table runs anything but a SELECT, or changes the database', () => {
    TARGETS.forEach((target) => {
      menuFor(rowFor(target), ctx()).forEach((item) => {
        const effect = actionById(item.key).effect(rowFor(target).node, ctx());
        expect(['run', 'insertName', 'copy', 'ask']).toContain(effect.type);
        effect.type === 'run' && expect(effect.sql).toMatch(/^SELECT \* FROM /);
      });
    });
  });
});

describe('what the actions ask for', () => {
  const effectOf = (id, node, outline) => actionById(id).effect(node, ctx(outline));

  test('first rows is a run of its SELECT, of the object it is for', () => {
    expect(effectOf('firstRows', objectNode(orders))).toEqual({
      type: 'run', sql: 'SELECT * FROM sales."Orders"', subject: orders.ref,
    });
  });

  test('a name is written as stored, bare when that reaches the same object', () => {
    const at = (outline, object) => nameOf(object.ref, outline);
    expect(at(pg, orders)).toBe('sales."Orders"');
    expect(at(pg, table('public', 'orders'))).toBe('orders');
    expect(at(pg, table('public', 'Order Items'))).toBe('"Order Items"');
    const oracle = outlineOf({ dialect: 'oracle', schemas: ['HR', 'SALES'] });
    expect(at(oracle, table('HR', 'EMP'))).toBe('EMP');
    expect(at(oracle, table('SALES', 'EMP'))).toBe('SALES.EMP');
    expect(at(oracle, table('SALES', 'emp'))).toBe('SALES."emp"');
    const mssql = outlineOf({ dialect: 'mssql', schemas: ['dbo', 'sales'] });
    expect(at(mssql, table('dbo', 'Plan'))).toBe('[Plan]');
    expect(at(mssql, table('sales', 'Order'))).toBe('sales.[Order]');
    const mysql = outlineOf({ dialect: 'mysql', schemas: null });
    expect(at(mysql, table(null, 'order'))).toBe('`order`');
    const sqlite = outlineOf({ dialect: 'sqlite', schemas: null });
    expect(firstRowsSql(table(null, '訂單').ref, sqlite)).toBe('SELECT * FROM "訂單"');
  });

  test('a view is run like a table', () => {
    expect(firstRowsSql(viewObject('public', 'v_totals').ref, pg)).toBe('SELECT * FROM v_totals');
  });

  test('insert name carries the parts that reach the object, and the style of its database', () => {
    expect(effectOf('insertName', objectNode(orders))).toEqual({
      type: 'insertName', parts: ['sales', 'Orders'], style: STYLES.postgresql,
    });
    expect(effectOf('insertName', objectNode(table('public', 'x'))).parts).toEqual(['x']);
  });

  test('a column is its name alone, in insert and in copy', () => {
    const node = { type: 'column', owner: orders.ref, column };
    expect(effectOf('insertName', node)).toEqual({
      type: 'insertName', parts: ['Id'], style: STYLES.postgresql,
    });
    expect(effectOf('copyName', node)).toEqual({ type: 'copy', text: '"Id"' });
  });

  test('copy writes the name as it is written in SQL', () => {
    expect(effectOf('copyName', objectNode(orders))).toEqual({ type: 'copy', text: 'sales."Orders"' });
    expect(effectOf('copyName', objectNode(table('public', 'a.b')))).toEqual({ type: 'copy', text: '"a.b"' });
  });

  test('refresh of a table is the details of that table, of the others the whole target', () => {
    expect(effectOf('refreshObject', objectNode(orders))).toEqual({
      type: 'ask', request: { type: 'refreshObject', ref: orders.ref },
    });
    expect(effectOf('refresh', { type: 'group' })).toEqual({ type: 'ask', request: { type: 'refresh' } });
  });
});
