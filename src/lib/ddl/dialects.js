// The kinds of DDL script 匯入 DDL can read. Each entry reads a picked file and resolves to
// the result the Java engine gives ({ status, body: tables }), so the table picker does not
// care which one ran. Adding a dialect is adding an entry. No dom, react or fs imports: the
// caller passes `readFile(path) -> bytes` and `runEngine(path) -> Promise<result>`.
import { parseSqlServerDdl } from './sqlserver';
import { decodeSqlBytes } from './decode';
import { remarkSetting, namedByRemark } from '../remark';

const lower = v => `${v === undefined || v === null ? '' : v}`.toLowerCase();

// A remark goes through the project's name / comment split like a database reverse does.
const named = (remark, setting) => namedByRemark({ defName: remark || '' }, setting);

export const sqlServerTables = (parsed, dataSource) => {
  const setting = remarkSetting(dataSource);
  return parsed.tables.map(t => ({
    defKey: t.defKey,
    ...named(t.remark, setting),
    properties: {},
    fields: t.fields.map((f) => {
      const remark = named(f.remark, setting);
      return {
        defKey: f.defKey,
        defName: remark.defName,
        comment: [remark.comment, f.computed && `AS (${f.computed})`].filter(Boolean).join(' '),
        domain: '',
        type: f.type,
        len: f.len,
        scale: f.scale,
        primaryKey: f.primaryKey,
        notNull: f.notNull,
        autoIncrement: f.autoIncrement,
        defaultValue: f.defaultValue,
        hideInGraph: false,
        refDict: '',
      };
    }),
    indexes: t.indexes,
  }));
};

// What the import summary shows: counts of skipped statements by kind, the statements not
// understood and the warnings, each with its line.
export const importReport = (parsed) => {
  const counts = parsed.skipped.reduce((a, s) => ({ ...a, [s.kind]: (a[s.kind] || 0) + 1 }), {});
  return {
    tables: parsed.tables.length,
    skipped: Object.keys(counts).map(kind => ({ kind, count: counts[kind] })),
    unknown: parsed.skipped.filter(s => s.kind === 'unknown'),
    warnings: parsed.warnings,
  };
};

const readSqlServer = (path, { readFile, dataSource }) => new Promise((resolve) => {
  const parsed = parseSqlServerDdl(decodeSqlBytes(readFile(path)).text);
  resolve({ status: 'SUCCESS', body: sqlServerTables(parsed, dataSource), report: importReport(parsed) });
});

export const DDL_DIALECTS = [
  {
    key: 'sqlserver',
    label: 'ddlImport.dialect.sqlserver',
    databases: ['sqlserver', 'mssql'],
    parse: readSqlServer,
  },
  {
    key: 'generic',
    label: 'ddlImport.dialect.generic',
    databases: ['mysql', 'oceanbase'],
    parse: (path, { runEngine }) => runEngine(path),
  },
];

export const FALLBACK_DIALECT = 'generic';

export const dialectOf = key => DDL_DIALECTS.find(d => d.key === key)
  || DDL_DIALECTS.find(d => d.key === FALLBACK_DIALECT);

// The project's default database picks the dialect, else the one used last, else generic.
export const defaultDialect = (dataSource, lastUsed) => {
  const profile = (dataSource && dataSource.profile) || {};
  const db = (profile.dataTypeSupports || []).find(s => s.id === (profile.default || {}).db);
  const matched = db && DDL_DIALECTS.find(d => d.databases.includes(lower(db.defKey)));
  if (matched) {
    return matched.key;
  }
  return DDL_DIALECTS.some(d => d.key === lastUsed) ? lastUsed : FALLBACK_DIALECT;
};
