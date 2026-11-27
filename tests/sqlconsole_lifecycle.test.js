import {
  initialRunState, runButton, runReducer, shownRun,
} from '../src/lib/sqlconsole/lifecycle';

const unit = index => ({
  index, sql: `SELECT ${index}`, span: { start: index * 10, end: index * 10 + 8 }, line: index + 1, serverCap: true,
});
const plan = { units: [unit(0), unit(1)], dialect: 'mysql', maxRows: 1000 };
const danger = {
  unit: 0, reason: 'drop', span: { start: 0, end: 8 }, line: 1, preview: 'DROP TABLE t',
};
const result = index => ({
  index, ms: 3, items: [], cancelled: false,
});
const outcomeOf = stop => ({
  plan, startedAt: 100, ms: 9, units: [result(0)], stop,
});
const play = (events, from = initialRunState) => events.reduce(runReducer, from);
const request = (runId, dangers = []) => ({
  type: 'request', plan, dangers, runId, now: 100,
});

describe('runReducer', () => {
  test('a request with nothing dangerous runs at once and ends idle with its outcome', () => {
    const running = play([request(1)]);
    expect(running).toEqual({
      phase: 'running', runId: 1, plan, startedAt: 100, units: [],
    });
    const outcome = outcomeOf({ reason: 'completed' });
    expect(play([{ type: 'unit', runId: 1, unit: result(0) }, { type: 'settled', runId: 1, outcome }], running))
      .toEqual({ phase: 'idle', last: outcome });
  });

  test('a request with dangers waits for the answer', () => {
    const last = outcomeOf({ reason: 'completed' });
    const asking = play([request(2, [danger])], { phase: 'idle', last });
    expect(asking).toEqual({
      phase: 'confirming', runId: 2, plan, dangers: [danger], last,
    });
    expect(play([{ type: 'decline' }], asking)).toEqual({ phase: 'idle', last });
    expect(play([{ type: 'confirm', now: 250 }], asking)).toEqual({
      phase: 'running', runId: 2, plan, startedAt: 250, units: [],
    });
  });

  test('a plan without units starts nothing', () => {
    expect(runReducer(initialRunState, { ...request(1), plan: { ...plan, units: [] } })).toBe(initialRunState);
  });

  test('a second request changes nothing while a run is asked about, going on or being stopped', () => {
    const asking = play([request(1, [danger])]);
    const running = play([request(1)]);
    const stopping = play([request(1), { type: 'stop' }]);
    [asking, running, stopping].forEach((state) => {
      expect(runReducer(state, request(2))).toBe(state);
    });
  });

  test('units arrive in order, one at a time', () => {
    const running = play([request(1)]);
    const one = runReducer(running, { type: 'unit', runId: 1, unit: result(0) });
    expect(one.units).toEqual([result(0)]);
    expect(runReducer(one, { type: 'unit', runId: 1, unit: result(0) })).toBe(one);
    expect(runReducer(running, { type: 'unit', runId: 1, unit: result(1) })).toBe(running);
    const stopping = runReducer(one, { type: 'stop' });
    expect(runReducer(stopping, { type: 'unit', runId: 1, unit: result(1) }).units).toEqual([result(0), result(1)]);
  });

  test('stop works once, and only on a run that is going on', () => {
    const running = play([request(1)]);
    const stopping = runReducer(running, { type: 'stop' });
    expect(stopping).toEqual({ ...running, phase: 'cancelling' });
    expect(runReducer(stopping, { type: 'stop' })).toBe(stopping);
    expect(runReducer(initialRunState, { type: 'stop' })).toBe(initialRunState);
    const asking = play([request(1, [danger])]);
    expect(runReducer(asking, { type: 'stop' })).toBe(asking);
    const outcome = outcomeOf({ reason: 'cancelled' });
    expect(runReducer(stopping, { type: 'settled', runId: 1, outcome })).toEqual({ phase: 'idle', last: outcome });
  });

  test('what arrives late from an earlier run is dropped', () => {
    const first = outcomeOf({ reason: 'completed' });
    const second = play([request(1), { type: 'settled', runId: 1, outcome: first }, request(2)]);
    expect(runReducer(second, { type: 'unit', runId: 1, unit: result(0) })).toBe(second);
    expect(runReducer(second, { type: 'settled', runId: 1, outcome: first })).toBe(second);
    const idle = { phase: 'idle', last: first };
    expect(runReducer(idle, { type: 'settled', runId: 1, outcome: outcomeOf({ reason: 'cancelled' }) })).toBe(idle);
    expect(runReducer(idle, { type: 'unit', runId: 1, unit: result(1) })).toBe(idle);
  });

  test('answers and unknown events outside their phase change nothing', () => {
    const running = play([request(1)]);
    [{ type: 'confirm', now: 1 }, { type: 'decline' }, { type: 'constructor' }, { type: 'nothing' }, undefined]
      .forEach(event => expect(runReducer(running, event)).toBe(running));
    expect(runReducer(initialRunState, { type: 'confirm', now: 1 })).toBe(initialRunState);
  });
});

describe('what the tab shows of a run', () => {
  const last = outcomeOf({ reason: 'failed', unit: 0 });
  const states = {
    idle: initialRunState,
    finished: { phase: 'idle', last },
    asking: play([request(2, [danger])], { phase: 'idle', last }),
    running: play([request(2), { type: 'unit', runId: 2, unit: result(0) }], { phase: 'idle', last }),
    stopping: play([request(2), { type: 'stop' }], { phase: 'idle', last }),
  };

  test('the button follows the phase', () => {
    expect(Object.keys(states).map(name => runButton(states[name])))
      .toEqual(['run', 'run', 'run', 'stop', 'stopping']);
  });

  test('the panel shows the run at work, else the last one that ended', () => {
    expect(shownRun(states.idle)).toBe(null);
    const ended = {
      plan, startedAt: 100, units: last.units, stop: last.stop,
    };
    expect(shownRun(states.finished)).toEqual(ended);
    expect(shownRun(states.asking)).toEqual(ended);
    expect(shownRun(states.running)).toEqual({
      plan, startedAt: 100, units: [result(0)], stop: null,
    });
    expect(shownRun(states.stopping)).toEqual({
      plan, startedAt: 100, units: [], stop: null,
    });
  });
});
