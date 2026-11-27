// What the confirmation dialog of "copy to the current project" shows, derived from a
// `planTransfer` result. Pure: kinds are keys, the dialog translates them.

export const KIND_ORDER = ['entities', 'logicEntities', 'views', 'diagrams', 'dicts', 'terms', 'reportTemplates'];
export const DEPENDENCY_ORDER = ['entities', 'logicEntities', 'dicts', 'domains'];
// Domains are never replaced: an existing one is reused as it is.
const REPLACEABLE_DEPENDENCIES = ['entities', 'logicEntities', 'dicts'];

const list = x => (Array.isArray(x) ? x : []);

// totals.added: everything that is new, dependencies included. totals.renamed: copies that got a
// new name. totals.existing: items already in the current project that "replace" would
// overwrite (selected or pulled in as a dependency; existing domains are only reused).
export const transferSummary = (plan) => {
  const rows = KIND_ORDER.map(kind => ({
    kind,
    added: list(plan?.[kind]?.added),
    existing: list(plan?.[kind]?.existing),
    renamed: list(plan?.[kind]?.renamed),
  })).filter(r => r.added.length || r.existing.length || r.renamed.length);
  const dependencies = DEPENDENCY_ORDER.map((kind) => {
    const all = list(plan?.dependencies?.[kind]);
    return { kind, added: all.filter(d => !d.existing), existing: all.filter(d => d.existing) };
  }).filter(r => r.added.length || r.existing.length);
  const sum = (items, key) => items.reduce((n, r) => n + r[key].length, 0);
  const replaceable = dependencies.filter(d => REPLACEABLE_DEPENDENCIES.includes(d.kind));
  const totals = {
    added: sum(rows, 'added') + sum(dependencies, 'added'),
    existing: sum(rows, 'existing') + sum(replaceable, 'existing'),
    renamed: sum(rows, 'renamed'),
  };
  return { rows, dependencies, totals, hasExisting: totals.existing > 0 };
};

// Items that "replace" overwrites and that are open in a tab with unsaved edits. Saving the
// project folds the tab into it by id, so the copy would be lost. `tabs` is `getAllTabData()`,
// `target` the current project. Returns [{ kind, id, defKey, defName }].
const TAB_TYPE = { entities: 'entity', logicEntities: 'logicEntity', dicts: 'dict' };
const sameKey = (kind, a, b) => (kind === 'dicts' ? a === b
  : String(a || '').toLowerCase() === String(b || '').toLowerCase());

export const openEditConflicts = (plan, target, tabs) => {
  const edited = Object.keys(tabs || {}).map(k => tabs[k]).filter(t => t && t.data && !t.isInit);
  const summary = transferSummary(plan);
  const overwritten = kind => [
    ...list(summary.rows.find(r => r.kind === kind)?.existing),
    ...list(summary.dependencies.find(d => d.kind === kind)?.existing),
  ];
  return Object.keys(TAB_TYPE).flatMap(kind => overwritten(kind).map((item) => {
    const own = list(target?.[kind]).find(t => sameKey(kind, t.defKey, item.defKey));
    return own && edited.some(t => t.type === TAB_TYPE[kind] && t.data.id === own.id)
      ? { kind, id: own.id, defKey: own.defKey, defName: own.defName } : null;
  }).filter(Boolean));
};
