// Waiting for what a statement is written from. The store answers a request with a view that
// changes later; a person who chose "insert INSERT" waits for the columns of the table, and for
// nothing else. Pure over the store's own calls.

import {
  failed, objectId, ready, schemaKey,
} from './model';
import { ask, subscribe, view } from './store';

/**
 * The columns of a table or a view that the outline carried, or null: it did not (a database of
 * more than the limit, or that read failed), or the schema is not loaded.
 * @param {import('./store').CatalogView} current
 * @param {import('./model').ObjectRef} ref
 * @returns {ReadonlyArray<import('./model').Column> | null}
 */
export const outlineColumns = (current, ref) => {
  const contents = current.schemas.get(schemaKey(ref.schema));
  const columns = contents && contents.status === 'ready' && contents.value.columns;
  return (columns && columns.get(objectId(ref))) || null;
};

const GONE = failed({ code: 'GONE', message: '' });

/**
 * The details of `ref`, asked for and waited for. With `columnsOnly`, the columns the outline
 * carried are enough and nothing is asked: a SELECT and an INSERT need no more, and the first
 * use of a table then costs no JVM. What comes back is ready or failed (a cancel is a failure),
 * and failed with code GONE when the catalog is dropped meanwhile.
 * @param {string} key
 * @param {import('./model').ObjectRef} ref
 * @param {{shell: Object, columnsOnly?: boolean}} options
 * @returns {Promise<import('./model').Load<import('./model').Details>>}
 */
export const detailsOf = (key, ref, { shell, columnsOnly = false }) => new Promise((resolve) => {
  const id = objectId(ref);
  const first = view(key);
  const known = columnsOnly && first && outlineColumns(first, ref);
  if (known) {
    resolve(ready(ref.kind === 'view'
      ? { kind: 'view', columns: known } : { kind: 'table', columns: known, indexes: [], keys: [] }));
    return;
  }
  let stop = () => {};
  const check = () => {
    const now = view(key);
    const load = now && now.details.get(id);
    if (now && (!load || load.status === 'loading' || load.status === 'idle')) {
      return;
    }
    stop();
    resolve(now ? load : GONE);
  };
  stop = subscribe(key, check);
  ask(key, { type: 'details', ref }, shell);
  check();
});
