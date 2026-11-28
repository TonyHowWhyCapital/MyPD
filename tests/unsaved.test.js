import React from 'react';
import {
  registerUnsaved, collectUnsaved, planQuestion, settleUnsaved, resetUnsavedForTest,
  openDialogSource, titleText,
} from '../src/lib/unsaved';

const save = () => {};

beforeEach(resetUnsavedForTest);

describe('what the sources report', () => {
  test('with no source there is nothing to lose', () => {
    expect(planQuestion(collectUnsaved('window'))).toEqual({ type: 'none' });
  });

  test('a source is asked until it unregisters, and unregistering twice is harmless', () => {
    const off = registerUnsaved({ probe: () => ({ kind: 'draft', label: 'A' }) });
    expect(collectUnsaved('window').drafts).toEqual(['A']);
    off();
    off();
    expect(collectUnsaved('window').drafts).toEqual([]);
  });

  test('the same source object registered twice stays registered until both are gone', () => {
    const source = { probe: () => ({ kind: 'draft', label: 'A' }) };
    const off1 = registerUnsaved(source);
    const off2 = registerUnsaved(source);
    off1();
    expect(collectUnsaved('window').drafts).toEqual(['A']);
    off2();
    expect(collectUnsaved('window').drafts).toEqual([]);
  });

  test('a probe learns what is leaving', () => {
    const seen = [];
    registerUnsaved({ probe: (leaving) => { seen.push(leaving); return null; } });
    collectUnsaved('window');
    collectUnsaved('project');
    expect(seen).toEqual(['window', 'project']);
  });

  test('a probe may return one finding, several, or nothing', () => {
    registerUnsaved({ probe: () => ({ kind: 'draft', label: 'one' }) });
    registerUnsaved({ probe: () => [{ kind: 'draft', label: 'two' }, { kind: 'running', label: 'run' }] });
    registerUnsaved({ probe: () => null });
    registerUnsaved({ probe: () => undefined });
    const report = collectUnsaved('window');
    expect(report.drafts).toEqual(['one', 'two']);
    expect(report.running).toEqual(['run']);
  });

  test('a probe that throws is reported as an unnamed draft, never silence', () => {
    registerUnsaved({ probe: () => { throw new Error('bug'); } });
    expect(collectUnsaved('window').drafts).toEqual(['']);
    expect(planQuestion(collectUnsaved('window')).type).toBe('loss');
  });

  test.each([
    ['an unknown kind', { kind: 'mystery' }],
    ['a finding with no kind', {}],
    ['a kind that is an inherited object property', { kind: 'toString' }],
    ['a project without a save function', { kind: 'project' }],
  ])('%s is reported as an unnamed draft', (name, finding) => {
    registerUnsaved({ probe: () => finding });
    const report = collectUnsaved('window');
    expect(report.drafts).toEqual(['']);
    expect(report.save).toBeNull();
  });

  test('settle runs before the probes, and a throwing settle does not stop the others', () => {
    const order = [];
    registerUnsaved({ settle: () => { order.push('settle 1'); throw new Error('x'); }, probe: () => { order.push('probe 1'); return null; } });
    registerUnsaved({ settle: () => order.push('settle 2'), probe: () => { order.push('probe 2'); return null; } });
    settleUnsaved();
    collectUnsaved('window');
    expect(order).toEqual(['settle 1', 'settle 2', 'probe 1', 'probe 2']);
  });

  test('two project findings: the first save is kept, the second is a draft', () => {
    const first = () => {};
    registerUnsaved({ probe: () => ({ kind: 'project', save: first }) });
    registerUnsaved({ probe: () => ({ kind: 'project', save }) });
    const report = collectUnsaved('window');
    expect(report.save).toBe(first);
    expect(report.drafts).toEqual(['']);
  });

  test('a running finding that blocks the save marks the report', () => {
    registerUnsaved({ probe: () => ({ kind: 'running', label: 'x' }) });
    expect(collectUnsaved('window').blocked).toBe(false);
    registerUnsaved({ probe: () => ({ kind: 'running', blocksSave: true }) });
    expect(collectUnsaved('window').blocked).toBe(true);
  });
});

describe('the question', () => {
  const report = (extra = {}) => ({
    save: null, blocked: false, drafts: [], running: [], dialogs: [], ...extra,
  });

  test('project only: save', () => {
    expect(planQuestion(report({ save }))).toEqual({ type: 'save', save });
  });

  test.each([
    ['a draft', { drafts: ['T'] }, [{ id: 'lineDraft', data: { name: 'T' } }]],
    ['running work', { running: ['Q'] }, [{ id: 'lineRunning', data: { name: 'Q' } }]],
    ['an open dialog', { dialogs: ['D'] }, [{ id: 'lineDialog', data: { name: 'D' } }]],
  ])('%s alone: loss with one named line', (name, extra, lines) => {
    expect(planQuestion(report(extra))).toEqual({ type: 'loss', lines });
  });

  test('unnamed findings are counted in one line per group', () => {
    expect(planQuestion(report({ drafts: ['', ''], running: [''], dialogs: ['', '', ''] }))).toEqual({
      type: 'loss',
      lines: [
        { id: 'lineDraftUnnamed', data: { count: 2 } },
        { id: 'lineRunningUnnamed', data: { count: 1 } },
        { id: 'lineDialogUnnamed', data: { count: 3 } },
      ],
    });
  });

  test('equal names are listed once, and named lines come before the unnamed count', () => {
    expect(planQuestion(report({ drafts: ['', 'A', 'A', 'B'] })).lines).toEqual([
      { id: 'lineDraft', data: { name: 'A' } },
      { id: 'lineDraft', data: { name: 'B' } },
      { id: 'lineDraftUnnamed', data: { count: 1 } },
    ]);
  });

  test('project and losses: saveWithLoss carrying the same save', () => {
    const question = planQuestion(report({ save, drafts: ['T'] }));
    expect(question.type).toBe('saveWithLoss');
    expect(question.save).toBe(save);
    expect(question.lines).toEqual([{ id: 'lineDraft', data: { name: 'T' } }]);
  });

  test('project while a write is in flight: loss, with the project as the first line and no save', () => {
    const question = planQuestion(report({ save, blocked: true, running: [''] }));
    expect(question).toEqual({
      type: 'loss',
      lines: [{ id: 'lineProject' }, { id: 'lineRunningUnnamed', data: { count: 1 } }],
    });
  });

  test('no project and a write in flight: loss without a project line', () => {
    expect(planQuestion(report({ blocked: true, running: [''] }))).toEqual({
      type: 'loss', lines: [{ id: 'lineRunningUnnamed', data: { count: 1 } }],
    });
  });

  test('the home page: a dialog alone asks, the loading mask alone asks', () => {
    registerUnsaved({ probe: () => ({ kind: 'dialog', label: 'New project' }) });
    expect(planQuestion(collectUnsaved('window')).type).toBe('loss');
    resetUnsavedForTest();
    registerUnsaved({ probe: () => ({ kind: 'running', blocksSave: true }) });
    expect(planQuestion(collectUnsaved('window')).type).toBe('loss');
  });
});

describe('a dialog that counts itself', () => {
  test('it reports while open and stops when it ends', () => {
    const { end } = openDialogSource(() => 'Settings');
    expect(collectUnsaved('window').dialogs).toEqual(['Settings']);
    end();
    expect(collectUnsaved('window').dialogs).toEqual([]);
  });

  test('its label is read at ask time', () => {
    let title = 'Before';
    openDialogSource(() => title);
    title = 'After';
    expect(collectUnsaved('window').dialogs).toEqual(['After']);
  });

  test('content that claims the dialog replaces its line until the claim is released', () => {
    const { scope } = openDialogSource(() => 'Tool');
    const release = scope.claim();
    expect(collectUnsaved('window').dialogs).toEqual([]);
    release();
    release();
    expect(collectUnsaved('window').dialogs).toEqual(['Tool']);
  });

  test('two claims keep the line away until both are released', () => {
    const { scope } = openDialogSource(() => 'Tool');
    const a = scope.claim();
    const b = scope.claim();
    a();
    expect(collectUnsaved('window').dialogs).toEqual([]);
    b();
    expect(collectUnsaved('window').dialogs).toEqual(['Tool']);
  });
});

describe('titleText', () => {
  test('reads a string, a number, and the text inside an element with an icon', () => {
    expect(titleText('Settings')).toBe('Settings');
    expect(titleText(7)).toBe('7');
    expect(titleText(React.createElement('span', null, React.createElement('i'), 'Rename', ' it'))).toBe('Rename it');
  });

  test('gives an empty text for anything else', () => {
    expect(titleText(undefined)).toBe('');
    expect(titleText(null)).toBe('');
    expect(titleText(React.createElement('i'))).toBe('');
  });
});
