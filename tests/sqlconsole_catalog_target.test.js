import {
  catalogKeyOfPlan, catalogTarget, connOfTarget,
} from '../src/lib/sqlconsole/catalog/target';

const pg = (props = {}, extra = {}) => ({
  defKey: 'pg1',
  defName: 'Main PG',
  properties: {
    driver_class_name: 'org.postgresql.Driver',
    url: 'jdbc:postgresql://db.example:5432/sales',
    username: 'reader',
    password: 'Sup3r-Secret-pw',
    ...props,
  },
  ...extra,
});
const dsOf = (...conns) => ({ dbConn: conns });
const FILE = '/work/model.pdma.json';
const keyOf = (conn, database = '', file = FILE) => catalogTarget(dsOf(conn), conn, database, file).key;

describe('catalog target key', () => {
  it('is null while the connection has no url or no driver, and without a connection', () => {
    expect(catalogTarget(dsOf(), null, '', FILE)).toBeNull();
    expect(catalogTarget(dsOf(pg({ url: ' ' })), pg({ url: ' ' }), '', FILE)).toBeNull();
    expect(catalogTarget(dsOf(pg({ driver_class_name: '' })), pg({ driver_class_name: '' }), '', FILE))
      .toBeNull();
  });

  it('names the connection, the database and the dialect of the tab', () => {
    const conn = pg();
    expect(catalogTarget(dsOf(conn), conn, '', FILE)).toMatchObject({
      connKey: 'pg1',
      database: '',
      dialect: 'postgresql',
      title: { conn: 'Main PG', database: 'sales' },
    });
    expect(catalogTarget(dsOf(conn), conn, 'billing', FILE).title).toEqual(
      { conn: 'Main PG', database: 'billing' },
    );
  });

  it('is the same for the same target and holds nothing readable, the password least of all', () => {
    const conn = pg();
    const target = catalogTarget(dsOf(conn), conn, '', FILE);
    expect(target.key).toBe(keyOf(pg()));
    expect(target.key).toMatch(/^cat:[0-9a-f]{64}$/);
    ['Sup3r-Secret-pw', 'reader', 'db.example', FILE, 'pg1'].forEach(
      secret => expect(JSON.stringify(target.key)).not.toContain(secret),
    );
  });

  it.each([
    ['another url', c => ({ ...c, properties: { ...c.properties, url: 'jdbc:postgresql://other:5432/sales' } })],
    ['another driver', c => ({ ...c, properties: { ...c.properties, driver_class_name: 'org.other.Driver' } })],
    ['another user', c => ({ ...c, properties: { ...c.properties, username: 'writer' } })],
    ['another custom driver', c => ({ ...c, properties: { ...c.properties, customer_driver: '/x/driver.jar' } })],
    ['another connection', c => ({ ...c, defKey: 'pg2' })],
  ])('changes with %s', (name, edit) => {
    expect(keyOf(edit(pg()))).not.toBe(keyOf(pg()));
  });

  it('changes with the database chosen for the tab and with the project file', () => {
    expect(keyOf(pg(), 'billing')).not.toBe(keyOf(pg()));
    expect(keyOf(pg(), 'billing')).not.toBe(keyOf(pg(), 'sales2'));
    expect(keyOf(pg(), '', '/other/model.pdma.json')).not.toBe(keyOf(pg()));
  });

  it('does not change with the password, which Refresh covers', () => {
    expect(keyOf(pg({ password: 'changed' }))).toBe(keyOf(pg()));
  });

  it('reads a url that cannot take a database as it is', () => {
    const lite = { defKey: 'l', properties: { driver_class_name: 'org.sqlite.JDBC', url: 'jdbc:sqlite:/tmp/a.db' } };
    const target = catalogTarget(dsOf(lite), lite, '', FILE);
    expect(target).toMatchObject({ dialect: 'sqlite', title: { conn: 'l', database: '' } });
  });
});

describe('the connection of a target', () => {
  const conn = pg();
  const target = catalogTarget(dsOf(conn), conn, 'billing', FILE);

  it('is found again by its defKey', () => {
    expect(connOfTarget(dsOf(pg(), pg({}, { defKey: 'other' })), target, FILE).defKey).toBe('pg1');
  });

  it('is gone when the connection was deleted', () => {
    expect(connOfTarget(dsOf(pg({}, { defKey: 'other' })), target, FILE)).toBeNull();
    expect(connOfTarget({}, target, FILE)).toBeNull();
  });

  it('is gone when the url, the driver or the user was edited, so a late call is refused', () => {
    expect(connOfTarget(dsOf(pg({ url: 'jdbc:postgresql://other:5432/sales' })), target, FILE)).toBeNull();
    expect(connOfTarget(dsOf(pg({ username: 'writer' })), target, FILE)).toBeNull();
  });

  it('still answers after a password change', () => {
    expect(connOfTarget(dsOf(pg({ password: 'new' })), target, FILE)).not.toBeNull();
  });
});

describe('the catalog a finished run belongs to', () => {
  const planOf = (key, database = '') => ({ conn: { key }, database });

  it('is the key of the target the plan ran on, even when the tab points elsewhere by now', () => {
    const conn = pg();
    expect(catalogKeyOfPlan(dsOf(conn), planOf('pg1', 'billing'), FILE)).toBe(keyOf(conn, 'billing'));
    expect(catalogKeyOfPlan(dsOf(conn), planOf('pg1'), FILE)).toBe(keyOf(conn));
  });

  it('is null when the connection is gone', () => {
    expect(catalogKeyOfPlan(dsOf(pg()), planOf('gone'), FILE)).toBeNull();
    expect(catalogKeyOfPlan({}, planOf('pg1'), FILE)).toBeNull();
  });
});
