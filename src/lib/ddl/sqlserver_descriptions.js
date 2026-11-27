// Descriptions that a script cannot state as literals but that are plain to read: rows of
// (table, column or NULL, text) put into a table variable and fed to sp_addextendedproperty
// through a cursor and variables, all in one batch. Pure: no dom, no fs.
//
// batch = {
//   tableVars: { '@d': ['T', 'C', 'D'] },                          DECLARE @d TABLE (...)
//   inserts: [{ target: '@d', columns: ['T', 'C', 'D'] | null, rows: [[v, ...]], line }],
//   selectInserts: [{ target: '@d', line }],                       INSERT @d ... SELECT
//   cursors: { cur: { source: '@d', columns: ['T', 'C', 'D'] } },  DECLARE cur CURSOR FOR SELECT
//   fetches: [{ cursor: 'cur', into: ['@T', '@C', '@Desc'] }],
//   calls: [{ args: { value, level1name, level2name, ... }, line }],
// }
// A row value is a string, null, or undefined when it is not a literal. An argument is
// { variable: '@x' } or { literal: 'text' | null }.

const lower = v => `${v === undefined || v === null ? '' : v}`.toLowerCase();

export const emptyDescriptionBatch = () => ({
  tableVars: {}, inserts: [], selectInserts: [], cursors: {}, fetches: [], calls: [],
});

// variable -> { source, column } through FETCH ... INTO and the cursor's SELECT list.
const variableColumns = (batch) => {
  const found = {};
  batch.fetches.forEach((f) => {
    const cursor = batch.cursors[lower(f.cursor)];
    if (!cursor) {
      return;
    }
    f.into.forEach((v, i) => {
      if (cursor.columns[i]) {
        found[lower(v)] = { source: lower(cursor.source), column: lower(cursor.columns[i]) };
      }
    });
  });
  return found;
};

const rowsOf = (batch, source) => batch.inserts
  .filter(ins => lower(ins.target) === source)
  .map((ins) => {
    const columns = (ins.columns || batch.tableVars[source] || []).map(lower);
    return ins.rows.map(row => columns.reduce((r, c, i) => ({ ...r, [c]: row[i] }), {}));
  })
  .reduce((a, b) => a.concat(b), []);

const isVariable = arg => !!(arg && arg.variable);

// The column order is known: each argument variable names a column of the variable table.
// The column of the column name comes from whichever call passes it, so the table-only call
// of an IF @C IS NULL ... ELSE ... pair reads the rows whose column is NULL.
const byMapping = (batch, calls, columns) => {
  const mapped = calls.map((call) => {
    const { value, level1name: table, level2name: column } = call.args;
    const v = columns[lower(value && value.variable)];
    const t = columns[lower(table && table.variable)];
    const c = isVariable(column) ? columns[lower(column.variable)] : null;
    return v && t && v.source === t.source && (!c || c.source === v.source)
      ? { source: v.source, v: v.column, t: t.column, c: c && c.column } : null;
  }).filter(Boolean);
  const sources = Array.from(new Set(mapped.map(m => m.source)));
  return sources.map((source) => {
    const own = mapped.filter(m => m.source === source);
    const withColumn = own.find(m => m.c);
    return {
      source,
      remarks: rowsOf(batch, source).map(r => ({
        table: r[own[0].t],
        column: withColumn ? r[withColumn.c] : null,
        text: r[own[0].v],
      })),
    };
  });
};

// Without a cursor to follow, rows of three values read as (table, column or NULL, text).
const byShape = batch => batch.inserts
  .filter(ins => ins.target.startsWith('@'))
  .map(ins => ({
    source: lower(ins.target),
    remarks: ins.rows.filter(row => row.length === 3)
      .map(row => ({ table: row[0], column: row[1], text: row[2] })),
  }));

const usesVariables = call => isVariable(call.args.value) || isVariable(call.args.level1name);

// -> { remarks: [{ table, column, text }], warnings: [{ kind, line }] }
// The caller drops remarks that do not name a created table or one of its columns.
export const resolveVariableDescriptions = (batch) => {
  const calls = batch.calls.filter(usesVariables);
  if (calls.length === 0) {
    return { remarks: [], warnings: [] };
  }
  const columns = variableColumns(batch);
  const resolved = byMapping(batch, calls, columns);
  const groups = resolved.length > 0 ? resolved : byShape(batch);
  // A row is a table description when its column is NULL.
  const remarks = groups.reduce((a, g) => a.concat(g.remarks), [])
    .filter(r => typeof r.table === 'string' && typeof r.text === 'string'
      && (r.column === null || typeof r.column === 'string'));
  const sources = new Set(groups.map(g => g.source));
  const warnings = batch.selectInserts
    .filter(ins => sources.has(lower(ins.target)))
    .map(ins => ({ kind: 'descriptionsSelect', line: ins.line }));
  return { remarks, warnings };
};
