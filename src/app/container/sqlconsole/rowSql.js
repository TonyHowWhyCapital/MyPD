// Where the rows of a result set came from, and their SQL. The one place that joins the run, the
// catalog and the writers of lib/sqlconsole; the view only calls these two and shows what they say.
import { statementOfResult, tableOfQuery } from '../../../lib/sqlconsole/result_table';
import { rowSql } from '../../../lib/sqlconsole/row_sql';
import { DEFAULT_STYLES } from '../../../lib/sqlconsole/catalog/model';
import { tableOf } from '../../../lib/sqlconsole/catalog/wait';

/**
 * Where the rows of a result set came from, as far as the run tells: the statement's table,
 * and the tree's own object when the run was "first rows" of the tree.
 * @param {Object} plan    a RunPlan
 * @param {number} unitIndex
 * @param {number} at      place of the result set among the unit's result sets
 * @param {number|null} count   result sets of the unit; null when the unit is not whole (it holds
 *   an `elided` item), which tells nothing about where a result set came from
 * @returns {{text: string, parts: string[], ref: Object|null} | null}   ref: an ObjectRef of
 *   catalog/model.js; null: not one table
 */
export const originOf = (plan, unitIndex, at, count) => {
  const unit = plan.units[unitIndex];
  if (!unit || count === null) {
    return null;
  }
  const statement = statementOfResult(unit.sql, plan.dialect, at, count);
  const table = statement === null ? null : tableOfQuery(statement, plan.dialect);
  if (!table) {
    return null;
  }
  const { subject } = plan;
  const ref = subject && (subject.kind === 'table' || subject.kind === 'view') ? subject : null;
  return { ...table, ref };
};

/**
 * The catalog a run's rows may be looked up in: the tab's present target, and only when the run
 * ran on that connection and database. A run older than a change of connection has none.
 * @param {Object} plan
 * @param {{key: string, connKey: string, database: string} | null} target   the tab's own
 * @returns {string|null}
 */
export const catalogKeyFor = (plan, target) => (target && plan.conn.key === target.connKey
  && plan.database === target.database ? target.key : null);

/**
 * The SQL of `form` for `rows`, with the table's columns and key read from the catalog when
 * there is one.
 * @param {string} form
 * @param {{origin: Object, dialect: string, columns: Object[], rows: Array[]}} of
 * @param {{key: string|null, shell: Object}} catalog   key null: no catalog for this run
 * @returns {Promise<{text: string, notes: import('../../../lib/sqlconsole/row_sql').RowNotes,
 *   failure: {code: string, message: string}|null}>}
 *   failure: why the table's columns could not be read (then notes.unknown is true)
 */
export const writeRows = async (form, of, catalog) => {
  const {
    origin, dialect, columns, rows,
  } = of;
  let found = null;
  if (catalog.key) {
    found = await tableOf(catalog.key, origin.ref ? { ref: origin.ref } : { parts: origin.parts },
      { shell: catalog.shell });
  }
  const outline = found && found.outline;
  const table = {
    name: origin.text,
    dialect,
    style: outline ? outline.style : DEFAULT_STYLES[dialect] || DEFAULT_STYLES.generic,
    columns: found && found.columns
      ? found.columns.map(column => ({ name: column.name, key: column.key === 'primary' })) : null,
  };
  const { text, notes } = rowSql(form, table, columns, rows);
  return { text, notes, failure: found && found.failure ? found.failure : null };
};
