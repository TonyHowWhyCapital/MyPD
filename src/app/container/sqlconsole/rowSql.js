// Where the rows of a result set came from, and their SQL. The one place that joins the run, the
// catalog and the writers of lib/sqlconsole; the view only calls these two and shows what they say.
import { tokensOf } from '../../../lib/ddl_statements';
import { plainColumns, statementOfResult, tableOfQuery } from '../../../lib/sqlconsole/result_table';
import { rowSql } from '../../../lib/sqlconsole/row_sql';
import { DEFAULT_STYLES } from '../../../lib/sqlconsole/catalog/model';
import { tableAfterRefresh, tableOf } from '../../../lib/sqlconsole/catalog/wait';

/**
 * Where the rows of a result set came from, as far as the run tells: the statement's table,
 * and the tree's own object when the run was "first rows" of the tree.
 * @param {Object} plan    a RunPlan
 * @param {number} unitIndex
 * @param {number} at      place of the result set among the unit's result sets
 * @param {number|null} count   result sets of the unit; null when the unit is not whole (it holds
 *   an `elided` item), which tells nothing about where a result set came from
 * @returns {{text: string, parts: string[], quoted: boolean[], items: Object[], ref: Object|null}
 *   | null}   items: the select list (SelectItem of result_table.js); ref: an ObjectRef of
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

const SCHEMA_WORDS = ['SEARCH_PATH', 'SCHEMA', 'CURRENT_SCHEMA'];

// a unit after which a bare name may reach another database or schema than the tab's
const movesNames = (unit, dialect) => {
  const words = tokensOf(unit.sql, dialect).map(token => token.word);
  const [first, second] = words;
  if (first === 'USE') {
    return true;
  }
  const set = first === 'SET' ? 1 : (first === 'ALTER' && second === 'SESSION' && words[2] === 'SET' && 3);
  if (!set) {
    return false;
  }
  const at = ['SESSION', 'LOCAL'].includes(words[set]) ? set + 1 : set;
  return SCHEMA_WORDS.includes(words[at]) || (words[at] === 'CURRENT' && words[at + 1] === 'SCHEMA');
};

/**
 * The catalog a run's rows may be looked up in: the tab's present target, and only when the run
 * ran on that connection and database, and no unit of it moved where names point (USE, SET
 * search_path and the like). A run older than a change of connection has none.
 * @param {Object} plan
 * @param {{key: string, connKey: string, database: string} | null} target   the tab's own
 * @returns {string|null}
 */
export const catalogKeyFor = (plan, target) => (target && plan.conn.key === target.connKey
  && plan.database === target.database
  && !plan.units.some(unit => movesNames(unit, plan.dialect)) ? target.key : null);

/**
 * The SQL of `form` for `rows`, with the table's columns and key read from the catalog when
 * there is one. A name the catalog does not hold is looked up again after one refresh of it.
 * @param {string} form
 * @param {{origin: Object, dialect: string, columns: Object[], rows: Array[]}} of
 * @param {{key: string|null, shell: Object}} catalog   key null: no catalog for this run
 * @returns {Promise<{text: string, notes: import('../../../lib/sqlconsole/row_sql').RowNotes,
 *   refused: import('../../../lib/sqlconsole/row_sql').Refusal,
 *   failure: {code: string, message: string}|null}>}
 *   failure: why the table's columns could not be read (then notes.unknown is true)
 */
export const writeRows = async (form, of, catalog) => {
  const {
    origin, dialect, columns, rows,
  } = of;
  let found = null;
  if (catalog.key) {
    const named = origin.ref ? { ref: origin.ref } : { parts: origin.parts, quoted: origin.quoted };
    found = await tableOf(catalog.key, named, { shell: catalog.shell });
    // a table made after the tree was read: the catalog is read again once, as its refresh does
    if (!origin.ref && found.failure && found.failure.code === 'NOT_FOUND') {
      found = await tableAfterRefresh(catalog.key, named, { shell: catalog.shell }, found);
    }
  }
  const outline = found && found.outline;
  const table = {
    name: origin.text,
    dialect,
    style: outline ? outline.style : DEFAULT_STYLES[dialect] || DEFAULT_STYLES.generic,
    columns: found && found.columns ? found.columns.map(column => ({
      name: column.name, key: column.key === 'primary', fixed: column.computed === true,
    })) : null,
  };
  const plain = plainColumns(origin.items, columns);
  const { text, notes, refused } = rowSql(form, table,
    columns.map((column, at) => ({ ...column, plain: plain[at] })), rows);
  return {
    text, notes, refused, failure: found && found.failure ? found.failure : null,
  };
};
