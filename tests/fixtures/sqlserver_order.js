// A SQL Server project holding one order table, and the scripts MyPD writes for it.
const { _getAllDataSQLByFilter } = require('../../src/lib/utils');
const { packageChanges, getChanges } = require('../../src/lib/datasource_version_util');
const emptyProject = require('../../src/lib/template/empty.json');

const field = (defKey, type, more = {}) => ({
  id: `f-${defKey}`,
  defKey,
  defName: '',
  comment: '',
  domain: '',
  type,
  len: '',
  scale: '',
  primaryKey: false,
  notNull: false,
  autoIncrement: false,
  defaultValue: '',
  hideInGraph: false,
  refDict: '',
  baseType: '',
  extProps: {},
  ...more,
});
const index = (defKey, keys, unique = false) => ({
  id: `i-${defKey}`,
  defKey,
  defName: '',
  unique,
  comment: '',
  fields: keys.map(k => ({ id: `if-${defKey}-${k}`, fieldDefKey: `f-${k}`, ascOrDesc: 'A' })),
});
const order = () => ({
  id: 'e-order',
  defKey: 'T_ORDER',
  defName: '訂單',
  comment: '每筆委託一列',
  properties: {},
  fields: [
    field('ID', 'int', { primaryKey: true, notNull: true }),
    field('NAME', 'nvarchar', { len: 20, notNull: true, defName: '名稱', comment: '客戶的名稱' }),
    field('OPEN_AT', 'time', { len: 0 }),
    field('SEEN_AT', 'datetime2', { len: 3 }),
    field('QTY', 'int', { defaultValue: '0', notNull: true }),
    field('NOTE', 'nvarchar', { len: 50, defaultValue: "'none'" }),
  ],
  indexes: [index('IX_ORDER_NAME', ['NAME'])],
  correlations: [],
});
// a new project, SQL Server its database, holding `entities`
const project = (entities) => {
  const ds = JSON.parse(JSON.stringify(emptyProject));
  const db = ds.profile.dataTypeSupports.find(s => s.defKey === 'SQLServer').id;
  return { ...ds, entities, profile: { ...ds.profile, default: { ...ds.profile.default, db } } };
};
const dbOf = ds => ds.profile.default.db;
const createScript = ds => _getAllDataSQLByFilter(ds, dbOf(ds), ['createTable', 'createIndex']);
const alterScript = (before, after) => getChanges(
  packageChanges(after, before, dbOf(after)), after);
const edit = (entity, change) => {
  const next = JSON.parse(JSON.stringify(entity));
  change(next);
  return next;
};

module.exports = {
  field, index, order, project, createScript, alterScript, edit,
};
