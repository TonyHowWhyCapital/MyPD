import {
  parseConnLibrary, serializeConnLibrary, entryFromDbConn, entryFromImported, entryToDbConn,
  resolveEntryType, saveEntry, mergeEntries, removeEntry, toProjectDbConn,
} from '../src/lib/conn_library';
import { parseNavicat, toDbConn, importDbConns } from '../src/lib/dbconn_import';
import base from '../src/lib/template/empty.json';

const entry = (name, url = `jdbc:mysql://${name}/`, extra = {}) => ({
  id: `id-${name}`,
  name,
  dbType: 'MYSQL',
  properties: { driver_class_name: 'com.mysql.cj.jdbc.Driver', url, username: 'root', password: 'pw' },
  ...extra,
});
const mysqlId = base.profile.dataTypeSupports.find(s => s.defKey === 'MYSQL').id;
const ncx = `<?xml version="1.0"?><Connections Ver="1.4">
<Connection ConnectionName="Shop" ConnType="MYSQL" Host="10.0.0.5" Port="3307" UserName="root" Password=""/>
<Connection ConnectionName="Docs" ConnType="MONGODB" Host="mongo" Port="27017"/></Connections>`;

describe('connection file text', () => {
  test('serialises with two-space indent and a final newline, and reads back the same', () => {
    const list = [entry('a'), entry('b', 'jdbc:mysql://b/', { properties: { ...entry('b').properties, customer_driver: '/x.jar' } })];
    const text = serializeConnLibrary(list);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "type": "mypd-connections"');
    expect(parseConnLibrary(text)).toEqual({ ok: true, connections: list });
  });

  test('tolerates a byte order mark', () => {
    expect(parseConnLibrary(String.fromCharCode(0xFEFF) + serializeConnLibrary([entry('a')])).ok).toBe(true);
  });

  test.each([
    ['not json', 'nope'],
    ['another file type', JSON.stringify({ type: 'mypd-glossary', version: 1, connections: [] })],
    ['a newer version', JSON.stringify({ type: 'mypd-connections', version: 2, connections: [] })],
    ['entries that are not a list', JSON.stringify({ type: 'mypd-connections', version: 1, connections: {} })],
    ['an entry without a url', JSON.stringify({ type: 'mypd-connections', version: 1, connections: [{ id: 'x', name: 'n', dbType: 'MYSQL', properties: {} }] })],
    ['an entry without a name', JSON.stringify({ type: 'mypd-connections', version: 1, connections: [{ id: 'x', dbType: 'MYSQL', properties: { url: 'u' } }] })],
  ])('rejects %s', (label, text) => {
    expect(parseConnLibrary(text)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('saving a project connection', () => {
  test('adds a new name, then updates it in place keeping id and position', () => {
    const first = saveEntry([], entry('a'));
    expect(first.outcome).toBe('added');
    const two = saveEntry(first.connections, entry('b')).connections;
    const again = saveEntry(two, { ...entry('a', 'jdbc:mysql://changed/'), id: 'new-id' });
    expect(again.outcome).toBe('updated');
    expect(again.connections.map(c => c.name)).toEqual(['a', 'b']);
    expect(again.connections[0]).toMatchObject({ id: 'id-a', properties: { url: 'jdbc:mysql://changed/' } });
  });

  test('saving the same connection twice leaves the file as it was', () => {
    const once = saveEntry([entry('a')], entry('a')).connections;
    expect(saveEntry(once, entry('a')).connections).toEqual(once);
  });
});

describe('merging connections', () => {
  test('skips what the file has on database type, url and user, whatever the case of the type', () => {
    const existing = [entry('a')];
    const dup = { ...entry('other', 'jdbc:mysql://a/'), dbType: 'mysql' };
    const fresh = entry('b');
    const out = mergeEntries(existing, [dup, fresh]);
    expect(out.added).toBe(1);
    expect(out.skipped).toBe(1);
    expect(out.connections.map(c => c.name)).toEqual(['a', 'b']);
  });

  test('renames on a name clash', () => {
    const out = mergeEntries([entry('a'), entry('a', 'jdbc:mysql://x/', { name: 'a (2)', id: 'i2' })],
      [entry('a', 'jdbc:mysql://other/')]);
    expect(out.connections.map(c => c.name)).toEqual(['a', 'a (2)', 'a (3)']);
  });

  test('the same merge a second time adds nothing, and ids stay unique', () => {
    const incoming = [entry('a'), entry('b'), entry('c', 'jdbc:mysql://c/')];
    const once = mergeEntries([entry('z', 'jdbc:mysql://z/')], incoming);
    const twice = mergeEntries(once.connections, incoming);
    expect(twice).toMatchObject({ added: 0, skipped: 3 });
    expect(twice.connections).toEqual(once.connections);
    expect(new Set(once.connections.map(c => c.id)).size).toBe(once.connections.length);
  });

  test('removes an entry by id', () => {
    expect(removeEntry([entry('a'), entry('b')], 'id-a').map(c => c.name)).toEqual(['b']);
  });
});

describe('library entry and project connection', () => {
  const dbConn = {
    defKey: 'k1',
    defName: 'Prod',
    type: mysqlId,
    properties: {
      driver_class_name: 'd', url: 'jdbc:mysql://h/', username: 'u', password: 'p', customer_driver: '/a.jar',
    },
  };

  test('a project connection survives a trip through the library', () => {
    const e = entryFromDbConn(dbConn, base);
    expect(e).toMatchObject({ name: 'Prod', dbType: 'MYSQL', properties: dbConn.properties });
    expect(entryToDbConn(e, base)).toMatchObject({
      defName: 'Prod', type: mysqlId, properties: dbConn.properties,
    });
  });

  test('another project that names the type in another case still resolves it', () => {
    const other = { profile: { dataTypeSupports: [{ id: 'zz', defKey: 'mysql' }] } };
    expect(resolveEntryType(entry('a'), other)).toBe('zz');
  });

  test('a project without the database type cannot take the entry', () => {
    const none = { profile: { dataTypeSupports: [] } };
    expect(resolveEntryType(entry('a'), none)).toBe('');
    expect(() => entryToDbConn(entry('a'), none)).toThrow(/Unsupported database type: MYSQL/);
  });

  test('importing a library entry goes through the project import, renaming a clash', () => {
    const out = importDbConns([dbConn], [entry('Prod')], base, toProjectDbConn);
    expect(out.map(d => d.defName)).toEqual(['Prod', 'Prod (2)']);
    expect(out[1].type).toBe(mysqlId);
  });

  test('a parsed Navicat connection makes the entry the project import would build', () => {
    const [shop, docs] = parseNavicat(ncx);
    const e = entryFromImported(shop);
    expect(e).toMatchObject({ name: 'Shop', dbType: 'MYSQL' });
    expect(e.properties).toEqual(toDbConn(shop, base).properties);
    expect(entryFromImported(docs)).toBeNull();
  });
});
