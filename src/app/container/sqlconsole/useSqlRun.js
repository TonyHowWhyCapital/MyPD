// The run of a tab: runReducer holds the state, this hook does what the state asks for.
//
//   confirming   ask (DangerConfirm); the answer is `confirm` or `decline`
//   running      startRun, once for the run; its units and its end come back with the runId
//   cancelling   cancel the run
//   unmount      cancel the run, once: closing the tab or the project stops a query on the
//                server. (A window that closes unmounts nothing; the Java tool then stops by
//                itself, its input having ended.) What already ran stays committed.
// A second request while a run is going on is the reducer's to drop; nothing is queued.
import {
  useCallback, useEffect, useReducer, useRef,
} from 'react';
import { FormatMessage } from 'components';
import { connections } from '../tools/testdata/generate/connInfo';
import { initialRunState, runReducer } from '../../../lib/sqlconsole/lifecycle';
import { startRun } from '../../../lib/sqlconsole/run';
import { askDanger } from './DangerConfirm';

const atWork = state => state.phase === 'running' || state.phase === 'cancelling';

// a run that never started: the connection of the plan is no longer in the project
const refusedOutcome = plan => ({
  plan,
  startedAt: Date.now(),
  ms: 0,
  units: [],
  stop: {
    reason: 'refused',
    error: { code: 'CONN_MISSING', message: FormatMessage.string({ id: 'sqlConsole.connMissing' }) },
  },
});

/**
 * @param {{getDataSource: () => Object, getConfig: () => Object}} shell
 * @returns {{state: Object, busy: boolean, request: (plan: Object, dangers: Object[]) => void,
 *   stop: () => void}}
 */
const useSqlRun = ({ getDataSource, getConfig }) => {
  const [state, dispatch] = useReducer(runReducer, initialRunState);
  const counter = useRef(0);
  const mounted = useRef(true);
  const handle = useRef(null);
  const send = useCallback((event) => {
    mounted.current && dispatch(event);
  }, []);
  const request = useCallback((plan, dangers) => {
    counter.current += 1;
    dispatch({
      type: 'request', plan, dangers, runId: counter.current, now: Date.now(),
    });
  }, []);
  const stop = useCallback(() => dispatch({ type: 'stop' }), []);

  const asking = state.phase === 'confirming' ? state.runId : 0;
  useEffect(() => {
    if (!asking) {
      return undefined;
    }
    const question = askDanger(state.plan, state.dangers, (ok) => {
      send(ok ? { type: 'confirm', now: Date.now() } : { type: 'decline' });
    });
    return question.close;
  }, [asking]);

  const going = atWork(state) ? state.runId : 0;
  useEffect(() => {
    if (!going) {
      return;
    }
    const { runId, plan } = state;
    const conn = connections(getDataSource()).find(c => c.defKey === plan.conn.key);
    if (!conn) {
      send({ type: 'settled', runId, outcome: refusedOutcome(plan) });
      return;
    }
    let cancelled = false;
    const run = startRun(plan, {
      dataSource: getDataSource(),
      config: getConfig(),
      conn,
      onUnit: unit => send({ type: 'unit', runId, unit }),
    });
    const mine = {
      cancel: () => {
        if (!cancelled) {
          cancelled = true;
          run.cancel();
        }
      },
    };
    handle.current = mine;
    run.promise.then((outcome) => {
      handle.current === mine && (handle.current = null);
      send({ type: 'settled', runId, outcome });
    });
  }, [going]);

  const stopping = state.phase === 'cancelling' ? state.runId : 0;
  useEffect(() => {
    stopping && handle.current && handle.current.cancel();
  }, [stopping]);

  useEffect(() => () => {
    mounted.current = false;
    handle.current && handle.current.cancel();
  }, []);

  return {
    state, busy: atWork(state), request, stop,
  };
};

export default useSqlRun;
