import { transferSummary, openEditConflicts } from '../src/lib/project_transfer_summary';

const it_ = (id, defKey, defName = '') => ({ id, defKey, defName });
const plan = (extra = {}) => ({
  entities: { added: [], existing: [] },
  logicEntities: { added: [], existing: [] },
  views: { added: [], renamed: [] },
  diagrams: { added: [], renamed: [] },
  dicts: { added: [], existing: [] },
  terms: { added: [], existing: [] },
  reportTemplates: { added: [], renamed: [] },
  dependencies: { entities: [], logicEntities: [], dicts: [], domains: [] },
  empty: false,
  ...extra,
});

describe('transferSummary', () => {
  test('rows follow the fixed kind order and omit empty kinds', () => {
    const s = transferSummary(plan({
      terms: { added: [it_('t', 'T')], existing: [] },
      entities: { added: [it_('e', 'A')], existing: [] },
      reportTemplates: { added: [], renamed: [{ ...it_('r', 'R'), as: 'R_1' }] },
    }));
    expect(s.rows.map(r => r.kind)).toEqual(['entities', 'terms', 'reportTemplates']);
    expect(s.rows[2].renamed[0].as).toBe('R_1');
  });

  test('dependencies split into new and already in the target, in order', () => {
    const s = transferSummary(plan({
      dependencies: {
        entities: [{ ...it_('e1', 'A'), existing: true }, { ...it_('e2', 'B'), existing: false }],
        logicEntities: [],
        dicts: [],
        domains: [{ ...it_('d', 'D'), existing: false }],
      },
    }));
    expect(s.dependencies.map(d => d.kind)).toEqual(['entities', 'domains']);
    expect(s.dependencies[0].added.map(x => x.defKey)).toEqual(['B']);
    expect(s.dependencies[0].existing.map(x => x.defKey)).toEqual(['A']);
  });

  test('totals count new and renamed items, and as existing only what was selected', () => {
    const s = transferSummary(plan({
      entities: { added: [it_('e', 'A')], existing: [it_('x', 'X')] },
      views: { added: [it_('v', 'V')], renamed: [{ ...it_('w', 'W'), as: 'W_1' }] },
      dependencies: {
        entities: [{ ...it_('e1', 'P'), existing: true }, { ...it_('e2', 'Q'), existing: false }],
        logicEntities: [],
        dicts: [],
        domains: [{ ...it_('d', 'D'), existing: true }],
      },
    }));
    expect(s.totals).toEqual({ added: 3, existing: 1, renamed: 1 });
    expect(s.hasExisting).toBe(true);
  });

  test('nothing existing means no choice to offer', () => {
    const s = transferSummary(plan({
      diagrams: { added: [it_('g', 'G')], renamed: [] },
      dependencies: { entities: [], logicEntities: [], dicts: [], domains: [{ ...it_('d', 'D'), existing: true }] },
    }));
    expect(s.hasExisting).toBe(false);
    expect(s.totals).toEqual({ added: 1, existing: 0, renamed: 0 });
  });

  test('an empty plan gives empty rows', () => {
    const s = transferSummary(plan());
    expect(s.rows).toEqual([]);
    expect(s.totals).toEqual({ added: 0, existing: 0, renamed: 0 });
  });
});

describe('openEditConflicts', () => {
  const target = {
    entities: [it_('te1', 'Orders'), it_('te2', 'Items')],
    logicEntities: [],
    dicts: [it_('td1', 'Status')],
  };
  const p = plan({
    entities: { added: [], existing: [it_('se1', 'ORDERS')] },
    dicts: { added: [], existing: [it_('sd1', 'Status')] },
    dependencies: { entities: [{ ...it_('se2', 'items'), existing: true }], logicEntities: [], dicts: [], domains: [] },
  });

  test('finds selected items open with unsaved edits, matching by code; a reused dependency is not one', () => {
    const tabs = {
      a: { type: 'entity', data: { id: 'te1' }, isInit: false },
      b: { type: 'entity', data: { id: 'te2' }, isInit: false },
      c: { type: 'dict', data: { id: 'td1' }, isInit: false },
    };
    expect(openEditConflicts(p, target, tabs).map(c => c.defKey)).toEqual(['Orders', 'Status']);
  });

  test('ignores tabs without edits, other items and other types', () => {
    const tabs = {
      a: { type: 'entity', data: { id: 'te1' }, isInit: true },
      b: { type: 'view', data: { id: 'te2' }, isInit: false },
      c: { type: 'entity', data: { id: 'other' }, isInit: false },
    };
    expect(openEditConflicts(p, target, tabs)).toEqual([]);
  });
});
