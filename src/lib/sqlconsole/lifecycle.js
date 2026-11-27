// The run of one query tab from the click to its end, as a reducer. Pure: asking for a
// confirmation, starting the tool and stopping it are done by whoever watches the phase.
//
//   idle ── request, nothing dangerous ──▶ running ── settled ──▶ idle (last = the outcome)
//   idle ── request, dangers ──▶ confirming ── confirm ──▶ running
//                                confirming ── decline ──▶ idle (last kept)
//   running ── stop ──▶ cancelling ── settled ──▶ idle (last = the outcome)
//
// RunState = {phase: 'idle', last: RunOutcome | null}
//          | {phase: 'confirming', runId, plan, dangers, last}
//          | {phase: 'running' | 'cancelling', runId, plan, startedAt, units: UnitOutcome[]}
// A finished run is `idle` with `last` set. An event that does not fit the phase returns the
// state it was given, the same object: a second Run or a held key during a run changes nothing.
// `unit` and `settled` carry the runId of their run, so what arrives late from an earlier run
// is dropped.
//
// Events: {type: 'request', plan, dangers, runId, now} | {type: 'confirm', now}
//       | {type: 'decline'} | {type: 'unit', runId, unit} | {type: 'stop'}
//       | {type: 'settled', runId, outcome}

export const initialRunState = { phase: 'idle', last: null };

const running = (runId, plan, startedAt) => ({
  phase: 'running', runId, plan, startedAt, units: [],
});
const atWork = state => state.phase === 'running' || state.phase === 'cancelling';

const TRANSITIONS = {
  request: (state, {
    plan, dangers, runId, now,
  }) => {
    if (state.phase !== 'idle' || !plan || plan.units.length === 0) {
      return state;
    }
    return dangers && dangers.length > 0
      ? {
        phase: 'confirming', runId, plan, dangers, last: state.last,
      }
      : running(runId, plan, now);
  },
  confirm: (state, { now }) => (state.phase === 'confirming'
    ? running(state.runId, state.plan, now) : state),
  decline: state => (state.phase === 'confirming' ? { phase: 'idle', last: state.last } : state),
  unit: (state, { runId, unit }) => (atWork(state) && runId === state.runId
    && unit.index === state.units.length ? { ...state, units: state.units.concat(unit) } : state),
  stop: state => (state.phase === 'running' ? { ...state, phase: 'cancelling' } : state),
  settled: (state, { runId, outcome }) => (atWork(state) && runId === state.runId
    ? { phase: 'idle', last: outcome } : state),
};

export const runReducer = (state, event) => {
  const known = event && Object.prototype.hasOwnProperty.call(TRANSITIONS, event.type);
  return known ? TRANSITIONS[event.type](state, event) : state;
};

// What the button of the toolbar is: 'run' | 'stop' | 'stopping'
export const runButton = state => ({
  idle: 'run', confirming: 'run', running: 'stop', cancelling: 'stopping',
}[state.phase]);

// The run the response panel shows: the one at work (stop: null), else the last one that ended;
// null before the first. -> {plan, startedAt, units, stop}
export const shownRun = (state) => {
  if (atWork(state)) {
    return {
      plan: state.plan, startedAt: state.startedAt, units: state.units, stop: null,
    };
  }
  return state.last ? {
    plan: state.last.plan,
    startedAt: state.last.startedAt,
    units: state.last.units,
    stop: state.last.stop,
  } : null;
};
