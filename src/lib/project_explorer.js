// The project explorer: custom groups over the recent-project list, what a project holds, and the
// selection inside another project. Pure data in, pure data out.

// What a project expands into. `selectionKey` is the key of the `onCopy` selection.
export const CATEGORIES = [
  { key: 'entities', selectionKey: 'entities', tabType: 'entity', icon: 'fa-table', labelId: 'project.entities' },
  { key: 'logicEntities', selectionKey: 'logicEntities', tabType: 'logicEntity', icon: 'fa-columns', labelId: 'project.logicEntities' },
  { key: 'views', selectionKey: 'views', tabType: 'view', icon: 'icon-shitu', labelId: 'project.views' },
  { key: 'diagrams', selectionKey: 'diagrams', tabType: 'diagram', icon: 'icon-guanxitu', labelId: 'project.diagram' },
  { key: 'dicts', selectionKey: 'dicts', tabType: 'dict', icon: 'icon-shujuzidian', labelId: 'project.dicts' },
  { key: 'glossary', selectionKey: 'terms', tabType: 'glossary', icon: 'fa-book', labelId: 'glossary.title' },
  { key: 'reportTemplates', selectionKey: 'reportTemplates', tabType: 'report', icon: 'fa-file-text-o', labelId: 'report.templates' },
];
const CATEGORY_BY_KEY = CATEGORIES.reduce((p, c) => ({ ...p, [c.key]: c }), {});
export const categoryOf = key => CATEGORY_BY_KEY[key];

// ---- groups -------------------------------------------------------------------------------

export const emptyGroupState = () => ({ groups: [], membership: {} });

export const normalizeGroupState = (raw) => {
  const groups = [];
  const seen = new Set();
  (raw && Array.isArray(raw.groups) ? raw.groups : []).forEach((g) => {
    if (g && typeof g.id === 'string' && g.id && typeof g.name === 'string' && !seen.has(g.id)) {
      seen.add(g.id);
      groups.push({ id: g.id, name: g.name });
    }
  });
  const membership = {};
  const source = raw && raw.membership && typeof raw.membership === 'object' ? raw.membership : {};
  Object.keys(source).forEach((path) => {
    if (seen.has(source[path])) membership[path] = source[path];
  });
  return { groups, membership };
};

// -> '' when `name` may be the name of group `id` ('' for a new group), else 'empty' or 'repeat'
export const validateGroupName = (state, id, name) => {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'empty';
  const lower = trimmed.toLowerCase();
  return state.groups.some(g => g.id !== id && g.name.trim().toLowerCase() === lower) ? 'repeat' : '';
};

const newGroupId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const addGroup = (state, name, id = newGroupId()) => ({
  ...state,
  groups: [...state.groups, { id, name: name.trim() }],
});

export const renameGroup = (state, id, name) => ({
  ...state,
  groups: state.groups.map(g => (g.id === id ? { ...g, name: name.trim() } : g)),
});

export const removeGroup = (state, id) => ({
  groups: state.groups.filter(g => g.id !== id),
  membership: Object.keys(state.membership).reduce((p, path) => (
    state.membership[path] === id ? p : { ...p, [path]: state.membership[path] }
  ), {}),
});

// `groupId` '' puts the project back to ungrouped; an unknown group changes nothing
export const moveProject = (state, path, groupId) => {
  if (!groupId) {
    const { [path]: removed, ...rest } = state.membership;
    return { ...state, membership: rest };
  }
  if (!state.groups.some(g => g.id === groupId)) return state;
  return { ...state, membership: { ...state.membership, [path]: groupId } };
};

// Moves the membership of a project to its new file path, as after a rename
export const renameMembership = (state, oldPath, newPath) => {
  if (oldPath === newPath || !state.membership[oldPath]) return state;
  const { [oldPath]: groupId, ...rest } = state.membership;
  return { ...state, membership: { ...rest, [newPath]: groupId } };
};

// The group a project path belongs to, '' for ungrouped
export const groupOfPath = (state, path) => {
  const id = state.membership[path];
  return state.groups.some(g => g.id === id) ? id : '';
};

// What dropping a dragged project on the row of `node` does. `node` is a typed key of the
// explorer rows; rows that belong to a project count as that project's group.
// -> { allowed, groupId }; `allowed` is false for a target without a group, or the group the
// project is already in.
export const resolveDrop = (state, dragPath, node) => {
  const none = { allowed: false, groupId: '' };
  if (!node || !dragPath) return none;
  let groupId;
  if (node.kind === 'group') {
    if (!state.groups.some(g => g.id === node.id)) return none;
    groupId = node.id;
  } else if (node.kind === 'ungrouped') {
    groupId = '';
  } else if (node.path) {
    groupId = groupOfPath(state, node.path);
  } else {
    return none;
  }
  return { allowed: groupId !== groupOfPath(state, dragPath), groupId };
};

// A project file is named `<name>.pdma.json`, so the name has to be a valid file name.
// -> '' | 'empty' | 'invalid'
export const validateProjectName = (name) => {
  const value = name || '';
  if (!value.trim()) return 'empty';
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(value) || value !== value.trim() || /^\.|\.$/.test(value)) return 'invalid';
  return '';
};

// Groups in stored order, projects in recent-list order. The ungrouped node is left out when it is
// empty, unless there are no groups at all.
export const explorerTree = (histories, state) => {
  const seen = new Set();
  // by name, not by the recent order: that one changes with every project that is opened
  const list = (histories || []).filter((h) => {
    if (!h || !h.path || seen.has(h.path)) return false;
    seen.add(h.path);
    return true;
  }).sort((x, y) => `${x.name || ''}`.localeCompare(`${y.name || ''}`, 'zh-Hant')
    || x.path.localeCompare(y.path));
  const known = new Set(state.groups.map(g => g.id));
  const groupOf = h => (known.has(state.membership[h.path]) ? state.membership[h.path] : '');
  const nodes = state.groups.map(g => ({
    kind: 'group', id: g.id, name: g.name, projects: list.filter(h => groupOf(h) === g.id),
  }));
  const rest = list.filter(h => !groupOf(h));
  return rest.length || !state.groups.length
    ? [...nodes, { kind: 'ungrouped', projects: rest }] : nodes;
};

// ---- contents of a project ----------------------------------------------------------------

// What the model tree shows for an entry (`getName` of the workspace)
export const itemLabel = (m) => {
  if (m.defKey === m.defName) return m.defName || '';
  if (m.defName) {
    const template = m.sysProps?.nameTemplate || m.nameTemplate || '{defKey}[{defName}]';
    return template.replace(/\{(\w+)\}/g, (all, word) => m[word] || m.defKey || '');
  }
  return m.defKey || '';
};

const toItem = (m, label = itemLabel) => ({
  id: m.id, defKey: m.defKey, defName: m.defName, label: label(m),
});
const termLabel = t => t.defName || t.defKey || '';

export const projectContents = (dataSource) => {
  const ds = dataSource || {};
  const list = key => (Array.isArray(ds[key]) ? ds[key] : []);
  return CATEGORIES.map((c) => {
    if (c.key === 'glossary') return { key: c.key, items: list('glossary').map(t => toItem(t, termLabel)) };
    if (c.key === 'reportTemplates') {
      const stored = Array.isArray(ds.profile?.reportTemplates) ? ds.profile.reportTemplates : [];
      return { key: c.key, items: stored.map(t => toItem(t, termLabel)) };
    }
    return { key: c.key, items: list(c.key).map(m => toItem(m)) };
  });
};

// ---- selection inside another project -----------------------------------------------------

export const emptySelection = () => ({ path: '', anchor: null, ids: {} });

// mode: 'single' | 'toggle' (ctrl/cmd) | 'range' (shift). `order` is the ids of the category as shown.
export const selectItem = (selection, path, category, id, order, mode) => {
  const single = { path, anchor: { category, id }, ids: { [category]: [id] } };
  if (mode === 'single' || selection.path !== path) return single;
  const current = selection.ids[category] || [];
  if (mode === 'toggle') {
    const next = current.includes(id) ? current.filter(i => i !== id) : [...current, id];
    return { path, anchor: { category, id }, ids: { ...selection.ids, [category]: next } };
  }
  const anchor = selection.anchor;
  if (!anchor || anchor.category !== category) return single;
  const from = order.indexOf(anchor.id);
  const to = order.indexOf(id);
  if (from < 0 || to < 0) return single;
  const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
  return { path, anchor, ids: { ...selection.ids, [category]: range } };
};

export const isSelected = (selection, path, category, id) => (
  selection.path === path && (selection.ids[category] || []).includes(id)
);

const emptyCopySelection = () => CATEGORIES.reduce((p, c) => ({ ...p, [c.selectionKey]: [] }), {});

// The `onCopy` selection of a context menu. `scope` is
// { kind: 'selection' } | { kind: 'category', key } | { kind: 'project' }
export const copySelection = (contents, selection, path, scope) => {
  const out = emptyCopySelection();
  contents.forEach((category) => {
    const target = CATEGORY_BY_KEY[category.key].selectionKey;
    if (scope.kind === 'project' || (scope.kind === 'category' && scope.key === category.key)) {
      out[target] = category.items.map(i => i.id);
    } else if (scope.kind === 'selection' && selection.path === path) {
      const chosen = selection.ids[category.key] || [];
      out[target] = category.items.map(i => i.id).filter(id => chosen.includes(id));
    }
  });
  return out;
};

export const hasCopySelection = copy => Object.keys(copy).some(k => copy[k].length > 0);
