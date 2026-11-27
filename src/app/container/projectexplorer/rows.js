// Flattens the explorer tree into the rows that are visible. A node is a typed key; `nodeId` only
// serves as the React key and the expanded-set key, nothing reads it back.
import { explorerTree } from '../../../lib/project_explorer';

export const nodeId = (n) => {
  switch (n.kind) {
    case 'group': return `group:${n.id}`;
    case 'ungrouped': return 'ungrouped';
    case 'project': return `project:${n.path}`;
    case 'cover': return `cover:${n.path}`;
    case 'category': return `category:${n.path}\u0000${n.key}`;
    case 'item': return `item:${n.path}\u0000${n.category}\u0000${n.id}`;
    default: return `note:${n.path}`;
  }
};

export const sameNode = (a, b) => !!a && !!b && nodeId(a) === nodeId(b);

const baseName = path => (path || '').split(/[\\/]/).pop();
export const projectName = h => h.name || baseName(h.path);

// expanded: { [nodeId]: node }, loaded: { [path]: { status, contents } }, missing: { [path]: true }
export const visibleRows = ({ histories, groupState, expanded, loaded, currentPath, currentContents, missing }) => {
  const rows = [];
  const isOpen = node => !!expanded[nodeId(node)];
  const push = (node, level, extra) => {
    const open = extra.expandable && isOpen(node);
    rows.push({ id: nodeId(node), node, level, ...extra, expanded: open });
    return open;
  };
  const addProject = (h, level) => {
    const node = { kind: 'project', path: h.path };
    const isCurrent = h.path === currentPath;
    const isMissing = !isCurrent && !!missing[h.path];
    const open = push(node, level, {
      name: projectName(h), current: isCurrent, missing: isMissing, history: h, expandable: !isMissing,
    });
    if (!open) return;
    const state = isCurrent ? { status: 'ready', contents: currentContents } : loaded[h.path];
    if (!state || state.status !== 'ready') {
      rows.push({
        id: nodeId({ kind: 'note', path: h.path }),
        node: { kind: 'note', path: h.path },
        level: level + 1,
        status: state ? state.status : 'loading',
        expandable: false,
        expanded: false,
      });
      return;
    }
    // the cover belongs to the project, so it comes before the categories
    push({ kind: 'cover', path: h.path }, level + 1, { expandable: false });
    state.contents.forEach((category) => {
      const catNode = { kind: 'category', path: h.path, key: category.key };
      const catOpen = push(catNode, level + 1, {
        categoryKey: category.key, count: category.items.length, expandable: category.items.length > 0,
      });
      if (catOpen) {
        const order = category.items.map(i => i.id);
        category.items.forEach((item) => {
          push({ kind: 'item', path: h.path, category: category.key, id: item.id }, level + 2, {
            name: item.label || item.defKey || item.id, order, expandable: false,
          });
        });
      }
    });
  };
  explorerTree(histories, groupState).forEach((g) => {
    const node = g.kind === 'group' ? { kind: 'group', id: g.id } : { kind: 'ungrouped' };
    const open = push(node, 0, { name: g.name, count: g.projects.length, expandable: true });
    if (open) g.projects.forEach(h => addProject(h, 1));
  });
  return rows;
};
