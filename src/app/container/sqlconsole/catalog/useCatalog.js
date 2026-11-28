// React glue to the catalog store. The only React code that calls it besides the sidebar.
//
//   useCatalogTarget(dataSource, draft, projectFile)   the tab's target, by the tab's own rules,
//                                                      or why it has none
//   useCatalogHold(target, projectFile)               the tab holds the entry of its target
//   useCatalogView(key)                                hear its changes, and read its view
//   useStaleAfterRun(runState, getDataSource, projectFile)
//   catalogNamesOf(key)                                the database names the completer joins
//   failureText(failure)                               what a failed call says
//
// React 16.8 has no useSyncExternalStore: the view is read from the store on render and a
// subscription forces a render when the entry changes.

import {
  useEffect, useLayoutEffect, useMemo, useReducer, useRef,
} from 'react';
import { pickConn } from '../../tools/testdata/generate/connInfo';
import { databaseOf } from '../target';
import { errorCodeText, isCheckCode } from '../../tools/testdata/rules/queryText';
import { say } from '../../tools/testdata/rules/i18n';
import { NOT_OFFERED } from '../../../../lib/sqlconsole/catalog/model';
import { catalogKeyOfPlan, catalogTarget } from '../../../../lib/sqlconsole/catalog/target';
import {
  acquire, markStale, subscribe, view,
} from '../../../../lib/sqlconsole/catalog/store';
import { changesCatalog } from '../../../../lib/sqlconsole/catalog/stale';
import { catalogNames } from '../../../../lib/sqlconsole/names';

const sameTarget = (a, b) => (a && a.key) === (b && b.key)
  && (!a || (a.title.conn === b.title.conn && a.title.database === b.title.database));

/**
 * The tab's target, or why it has none: `noTarget` (no connection, or one that is not complete)
 * or `notOffered` (a database of NOT_OFFERED). Whatever hangs on a target (the hold, the tree,
 * the names of the database) then has none, so nothing is read. The target's identity changes
 * only when its key or the names it shows do, so what hangs on it holds across keystrokes.
 * @returns {{target: import('../../../../lib/sqlconsole/catalog/target').CatalogTarget,
 *   absent: null} | {target: null, absent: 'noTarget'|'notOffered'}}
 */
export const useCatalogTarget = (dataSource, draft, projectFile) => {
  // a keystroke changes none of these, so it costs no hash. A target that cannot be made is no
  // target: the editor works whatever the sidebar is doing
  const next = useMemo(() => {
    try {
      const conn = pickConn(dataSource, draft.connKey);
      return conn ? catalogTarget(dataSource, conn, databaseOf(draft, conn), projectFile) : null;
    } catch (e) {
      return null;
    }
  }, [dataSource, draft.connKey, draft.database, projectFile]);
  const kept = useRef(null);
  if (!sameTarget(next, kept.current)) {
    kept.current = next;
  }
  const pointed = kept.current;
  if (!pointed) {
    return { target: null, absent: 'noTarget' };
  }
  return NOT_OFFERED.includes(pointed.dialect)
    ? { target: null, absent: 'notOffered' } : { target: pointed, absent: null };
};

/**
 * The tab holds the entry of its target for as long as it shows it, whether its sidebar is open or
 * not: the names of the database that the editor offers while typing are read from it. A layout
 * effect, so the entry exists before the sidebar's own effects subscribe to it.
 * @param {import('../../../../lib/sqlconsole/catalog/target').CatalogTarget | null} target
 * @param {string} projectFile
 */
export const useCatalogHold = (target, projectFile) => {
  const key = target ? target.key : '';
  useLayoutEffect(() => (target ? acquire(target, projectFile) : undefined), [key, projectFile]);
};

/**
 * The view of the entry of `key`, new at every change of it.
 * @param {string} key
 * @returns {import('../../../../lib/sqlconsole/catalog/store').CatalogView | null}
 */
export const useCatalogView = (key) => {
  const [, bump] = useReducer(n => n + 1, 0);
  useEffect(() => {
    const stop = subscribe(key, bump);
    // the entry may have changed between the render that read it and this effect
    bump();
    return stop;
  }, [key]);
  return view(key);
};

/**
 * Marks the catalog of the target a run ran on stale, once for each finished run, when the run
 * created, altered or dropped something. The plan names its own target, so a run that ended after
 * the tab moved on marks the catalog it ran against.
 * @param {Object} runState   run.state
 */
export const useStaleAfterRun = (runState, getDataSource, projectFile) => {
  const last = runState.phase === 'idle' ? runState.last : null;
  useEffect(() => {
    if (last && changesCatalog(last)) {
      markStale(catalogKeyOfPlan(getDataSource(), last.plan, projectFile));
    }
  }, [last]);
};

/**
 * The tables and views of the target's catalog as a name list. The same list while the catalog
 * has not changed, so the completer's join is remembered.
 * @param {string|null} key
 */
export const catalogNamesOf = key => catalogNames(key ? view(key) : null);

/**
 * What a failed call says: the code in the user's words where the tool has words for it (the
 * same ones the result panel uses for a run that failed), then the message itself, which stays
 * visible because it is the database's own. A code without words says only the message.
 * @param {import('../../../../lib/sqlconsole/catalog/model').Failure} failure
 * @returns {string}
 */
export const failureText = ({ code, message }) => {
  const known = isCheckCode(say, code) ? errorCodeText(say, code) : '';
  if (!known) {
    return message;
  }
  return message && message !== code ? `${known}（${message}）` : known;
};
