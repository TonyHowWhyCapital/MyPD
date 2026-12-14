import './Math';
import { connectionProperties, toDbConn, resolveType } from './dbconn_import';

export const LIBRARY_TYPE = 'mypd-connections';
export const LIBRARY_VERSION = 1;

const isText = v => typeof v === 'string';

const cleanEntry = (e) => {
  const p = e && e.properties;
  if (!e || !isText(e.id) || !e.id || !isText(e.name) || !isText(e.dbType) || !e.dbType
    || !p || typeof p !== 'object' || !isText(p.url)) {
    return null;
  }
  return {
    id: e.id,
    name: e.name,
    dbType: e.dbType,
    properties: {
      driver_class_name: isText(p.driver_class_name) ? p.driver_class_name : '',
      url: p.url,
      username: isText(p.username) ? p.username : '',
      password: isText(p.password) ? p.password : '',
      ...(isText(p.customer_driver) && p.customer_driver ? { customer_driver: p.customer_driver } : {}),
    },
  };
};

// -> {ok: true, connections} | {ok: false, reason: 'invalid'}
export const parseConnLibrary = (text) => {
  let data;
  try {
    const str = String(text);
    data = JSON.parse(str.charCodeAt(0) === 0xFEFF ? str.slice(1) : str);
  } catch (e) {
    return { ok: false, reason: 'invalid' };
  }
  if (!data || data.type !== LIBRARY_TYPE || !Array.isArray(data.connections)
    || (typeof data.version === 'number' && data.version > LIBRARY_VERSION)) {
    return { ok: false, reason: 'invalid' };
  }
  const connections = data.connections.map(cleanEntry);
  return connections.every(c => c) ? { ok: true, connections } : { ok: false, reason: 'invalid' };
};

export const serializeConnLibrary = connections => `${JSON.stringify({
  type: LIBRARY_TYPE, version: LIBRARY_VERSION, connections,
}, null, 2)}\n`;

const sameText = (a, b) => `${a}`.toLowerCase() === `${b}`.toLowerCase();
const supports = dataSource => dataSource?.profile?.dataTypeSupports || [];

// The project type id for the entry's database type; '' when the project has none.
export const resolveEntryType = (entry, dataSource) => {
  const support = supports(dataSource).find(s => sameText(s.defKey, entry.dbType));
  return support ? support.id : '';
};

// A project connection as a library entry, keyed by the portable database type name.
export const entryFromDbConn = (dbConn, dataSource) => {
  const support = supports(dataSource).find(s => s.id === dbConn.type);
  if (!support) {
    throw new Error(`Unknown database type: ${dbConn.type || ''}`);
  }
  const p = dbConn.properties || {};
  return cleanEntry({
    id: Math.uuid(),
    name: dbConn.defName || '',
    dbType: support.defKey,
    properties: { ...p, url: p.url || '' },
  });
};

// A connection parsed from Navicat, DBX or DBeaver as a library entry; null when unsupported.
export const entryFromImported = (conn) => {
  const found = connectionProperties(conn);
  return found && { id: Math.uuid(), name: conn.name, dbType: found.dbType, properties: found.properties };
};

export const entryToDbConn = (entry, dataSource) => {
  const type = resolveEntryType(entry, dataSource);
  if (!type) {
    throw new Error(`Unsupported database type: ${entry.dbType}`);
  }
  return { defKey: Math.uuid(), defName: entry.name, type, properties: { ...entry.properties } };
};

// The project type id for either kind of item; '' when the project cannot take it.
export const resolveItemType = (item, dataSource) => (item.dbType
  ? resolveEntryType(item, dataSource) : resolveType(item, dataSource));

// What the project import takes: a parsed connection or a library entry (told apart by dbType).
export const toProjectDbConn = (item, dataSource) => (item.dbType
  ? entryToDbConn(item, dataSource) : toDbConn(item, dataSource));

// Upsert by name: a same-named entry is replaced in place and keeps its id.
export const saveEntry = (connections, entry) => {
  const index = connections.findIndex(c => c.name === entry.name);
  if (index < 0) {
    return { connections: connections.concat(entry), outcome: 'added' };
  }
  return {
    connections: connections.map((c, i) => (i === index ? { ...entry, id: c.id } : c)),
    outcome: 'updated',
  };
};

const identity = e => [`${e.dbType}`.toLowerCase(), e.properties.url, e.properties.username].join('\n');

// Appends what the library does not have yet; one is the same as another on database type,
// url and user. A name clash renames the newcomer to `Name (2)`.
export const mergeEntries = (connections, incoming) => {
  const seen = new Set(connections.map(identity));
  const names = new Set(connections.map(c => c.name));
  const ids = new Set(connections.map(c => c.id));
  const added = [];
  incoming.forEach((entry) => {
    if (seen.has(identity(entry))) {
      return;
    }
    seen.add(identity(entry));
    let name = entry.name;
    for (let i = 2; names.has(name); i += 1) {
      name = `${entry.name} (${i})`;
    }
    names.add(name);
    const id = ids.has(entry.id) ? Math.uuid() : entry.id;
    ids.add(id);
    added.push({ ...entry, id, name });
  });
  return {
    connections: connections.concat(added),
    added: added.length,
    skipped: incoming.length - added.length,
  };
};

export const removeEntry = (connections, id) => connections.filter(c => c.id !== id);
