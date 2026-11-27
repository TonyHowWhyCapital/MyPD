import {
  emptyGroupState, normalizeGroupState, validateGroupName, addGroup, renameGroup, removeGroup,
  moveProject, explorerTree, projectContents, itemLabel, emptySelection, selectItem, isSelected,
  copySelection, hasCopySelection,
} from '../src/lib/project_explorer';
import { visibleRows, nodeId } from '../src/app/container/projectexplorer/rows';

const h = (path, name = path) => ({ path, name, describe: '', avatar: '', openedTime: 1 });
const withGroups = () => {
  let s = addGroup(emptyGroupState(), 'Core', 'a');
  s = addGroup(s, 'Archive', 'b');
  return s;
};

describe('group state', () => {
  test('normalizing tolerates garbage and drops membership of unknown groups', () => {
    expect(normalizeGroupState(null)).toEqual(emptyGroupState());
    expect(normalizeGroupState('x')).toEqual(emptyGroupState());
    expect(normalizeGroupState({ groups: 3, membership: [] })).toEqual(emptyGroupState());
    const raw = {
      groups: [{ id: 'a', name: 'A' }, { id: 'a', name: 'dup' }, { id: '', name: 'x' }, { name: 'no id' }, null, { id: 'c', name: 5 }],
      membership: { '/p1': 'a', '/p2': 'gone', '/p3': 7 },
    };
    expect(normalizeGroupState(raw)).toEqual({ groups: [{ id: 'a', name: 'A' }], membership: { '/p1': 'a' } });
  });

  test('a name is checked trimmed and case-insensitively, a group may keep its own name', () => {
    const s = withGroups();
    expect(validateGroupName(s, '', '   ')).toBe('empty');
    expect(validateGroupName(s, '', undefined)).toBe('empty');
    expect(validateGroupName(s, '', ' core ')).toBe('repeat');
    expect(validateGroupName(s, 'a', 'CORE')).toBe('');
    expect(validateGroupName(s, 'a', 'archive')).toBe('repeat');
    expect(validateGroupName(s, '', 'Fresh')).toBe('');
  });

  test('adding and renaming return new objects and trim the name', () => {
    const s = emptyGroupState();
    const added = addGroup(s, '  One ', 'x');
    expect(added).toEqual({ groups: [{ id: 'x', name: 'One' }], membership: {} });
    expect(s.groups).toEqual([]);
    const generated = addGroup(s, 'Two');
    expect(generated.groups[0].id).toBeTruthy();
    const renamed = renameGroup(added, 'x', ' Uno ');
    expect(renamed.groups[0].name).toBe('Uno');
    expect(added.groups[0].name).toBe('One');
  });

  test('removing a group ungroups its projects only', () => {
    let s = withGroups();
    s = moveProject(s, '/p1', 'a');
    s = moveProject(s, '/p2', 'b');
    const next = removeGroup(s, 'a');
    expect(next.groups.map(g => g.id)).toEqual(['b']);
    expect(next.membership).toEqual({ '/p2': 'b' });
    expect(s.membership).toEqual({ '/p1': 'a', '/p2': 'b' });
  });

  test('a project is in at most one group, "" ungroups, an unknown group changes nothing', () => {
    let s = withGroups();
    s = moveProject(s, '/p1', 'a');
    s = moveProject(s, '/p1', 'b');
    expect(s.membership).toEqual({ '/p1': 'b' });
    expect(moveProject(s, '/p1', 'nope')).toBe(s);
    expect(moveProject(s, '/p1', '').membership).toEqual({});
    expect(moveProject(s, '/never', '').membership).toEqual({ '/p1': 'b' });
  });
});

describe('explorerTree', () => {
  const list = [h('/1'), h('/2'), h('/3'), h('/4')];

  test('projects are listed by name, whatever the recent order is', () => {
    const recent = [{ path: '/b', name: '乙' }, { path: '/c', name: 'Alpha' }, { path: '/a', name: '甲' }];
    const names = explorerTree(recent, emptyGroupState())[0].projects.map(p => p.name);
    expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y, 'zh-Hant')));
    expect(explorerTree([...recent].reverse(), emptyGroupState())[0].projects.map(p => p.name)).toEqual(names);
  });

  test('groups keep their order', () => {
    let s = withGroups();
    s = moveProject(s, '/3', 'a');
    s = moveProject(s, '/1', 'a');
    s = moveProject(s, '/2', 'b');
    const tree = explorerTree(list, s);
    expect(tree.map(n => n.kind)).toEqual(['group', 'group', 'ungrouped']);
    expect(tree[0].projects.map(p => p.path)).toEqual(['/1', '/3']);
    expect(tree[1].projects.map(p => p.path)).toEqual(['/2']);
    expect(tree[2].projects.map(p => p.path)).toEqual(['/4']);
  });

  test('the ungrouped node is left out when empty, unless there are no groups', () => {
    let s = withGroups();
    list.forEach((p) => { s = moveProject(s, p.path, 'a'); });
    expect(explorerTree(list, s).map(n => n.kind)).toEqual(['group', 'group']);
    expect(explorerTree([], emptyGroupState())).toEqual([{ kind: 'ungrouped', projects: [] }]);
    expect(explorerTree(list, emptyGroupState())[0].projects).toHaveLength(4);
  });

  test('stale membership and repeated paths do not show up', () => {
    const s = { groups: [{ id: 'a', name: 'A' }], membership: { '/gone': 'a', '/1': 'removed' } };
    const tree = explorerTree([h('/1'), h('/1')], s);
    expect(tree[0].projects).toEqual([]);
    expect(tree[1].projects.map(p => p.path)).toEqual(['/1']);
  });
});

describe('projectContents', () => {
  const ds = {
    entities: [
      { id: 'e1', defKey: 'ORDERS', defName: '訂單' },
      { id: 'e2', defKey: 'SAME', defName: 'SAME' },
      { id: 'e3', defKey: 'KEYONLY', defName: '' },
      { id: 'e4', defKey: 'T', defName: 'Tpl', sysProps: { nameTemplate: '{defName}-{defKey}' } },
    ],
    logicEntities: [{ id: 'l1', defKey: 'L', defName: '邏輯' }],
    views: [], diagrams: [{ id: 'd1', defKey: 'D', defName: '圖' }],
    dicts: [{ id: 'c1', defKey: 'C', defName: '字典' }],
    glossary: [{ id: 't1', defName: '交易所' }],
    profile: { reportTemplates: [{ id: 'r1', defKey: 'k', defName: '月報' }] },
  };

  test('every category is listed in the tree order with its items', () => {
    const contents = projectContents(ds);
    expect(contents.map(c => c.key)).toEqual(
      ['entities', 'logicEntities', 'views', 'diagrams', 'dicts', 'glossary', 'reportTemplates'],
    );
    expect(contents[0].items.map(i => i.id)).toEqual(['e1', 'e2', 'e3', 'e4']);
    expect(contents[2].items).toEqual([]);
    expect(contents[5].items[0]).toMatchObject({ id: 't1', defName: '交易所', label: '交易所' });
    expect(contents[6].items[0]).toMatchObject({ id: 'r1', label: '月報' });
  });

  test('labels follow the model tree', () => {
    const [entities] = projectContents(ds);
    expect(entities.items.map(i => i.label)).toEqual(['ORDERS[訂單]', 'SAME', 'KEYONLY', 'Tpl-T']);
    expect(itemLabel({ defKey: 'A', defName: 'B', nameTemplate: '{defName}' })).toBe('B');
  });

  test('missing parts and unstored report templates give empty categories', () => {
    const contents = projectContents({ profile: {} });
    expect(contents.every(c => c.items.length === 0)).toBe(true);
    expect(projectContents(undefined)).toHaveLength(7);
    expect(projectContents({ glossary: 'bad', entities: null })[0].items).toEqual([]);
  });
});

describe('selection inside another project', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  const pick = (s, id, mode, category = 'entities', path = '/p') => selectItem(s, path, category, id, order, mode);

  test('single click replaces, ctrl toggles, shift selects a range', () => {
    let s = pick(emptySelection(), 'b', 'single');
    expect(s.ids).toEqual({ entities: ['b'] });
    s = pick(s, 'd', 'toggle');
    expect(s.ids.entities).toEqual(['b', 'd']);
    s = pick(s, 'b', 'toggle');
    expect(s.ids.entities).toEqual(['d']);
    s = pick(s, 'a', 'single');
    s = pick(s, 'c', 'range');
    expect(s.ids.entities).toEqual(['a', 'b', 'c']);
    s = pick(s, 'e', 'range');
    expect(s.ids.entities).toEqual(['a', 'b', 'c', 'd', 'e']);
    s = pick(s, 'a', 'range');
    expect(s.ids.entities).toEqual(['a']);
  });

  test('a range never crosses a category or a project', () => {
    let s = pick(emptySelection(), 'a', 'single', 'views');
    s = pick(s, 'c', 'range', 'entities');
    expect(s.ids).toEqual({ entities: ['c'] });
    s = pick(s, 'a', 'toggle', 'entities', '/other');
    expect(s.path).toBe('/other');
    expect(s.ids).toEqual({ entities: ['a'] });
    expect(isSelected(s, '/p', 'entities', 'a')).toBe(false);
    expect(isSelected(s, '/other', 'entities', 'a')).toBe(true);
  });

  test('the copy selection covers the selection, one category or the whole project', () => {
    const contents = projectContents({
      entities: [{ id: 'e1' }, { id: 'e2' }], dicts: [{ id: 'c1' }], glossary: [{ id: 't1' }, { id: 't2' }],
      profile: { reportTemplates: [{ id: 'r1' }] },
    });
    let s = selectItem(emptySelection(), '/p', 'entities', 'e2', ['e1', 'e2'], 'single');
    s = selectItem(s, '/p', 'glossary', 't1', ['t1', 't2'], 'toggle');
    expect(copySelection(contents, s, '/p', { kind: 'selection' })).toEqual({
      entities: ['e2'], logicEntities: [], views: [], diagrams: [], dicts: [], terms: ['t1'], reportTemplates: [],
    });
    expect(copySelection(contents, s, '/other', { kind: 'selection' }).entities).toEqual([]);
    expect(copySelection(contents, s, '/p', { kind: 'category', key: 'glossary' }).terms).toEqual(['t1', 't2']);
    const all = copySelection(contents, emptySelection(), '/p', { kind: 'project' });
    expect(all).toMatchObject({ entities: ['e1', 'e2'], dicts: ['c1'], terms: ['t1', 't2'], reportTemplates: ['r1'] });
    expect(hasCopySelection(all)).toBe(true);
    expect(hasCopySelection(copySelection(contents, emptySelection(), '/p', { kind: 'selection' }))).toBe(false);
  });

  test('the cover is never part of a copy selection', () => {
    const contents = projectContents({ entities: [{ id: 'e1' }], profile: {} });
    const all = copySelection(contents, emptySelection(), '/p', { kind: 'project' });
    expect(JSON.stringify(all)).not.toMatch(/cover/i);
    expect(hasCopySelection(copySelection(contents, emptySelection(), '/p', { kind: 'selection' }))).toBe(false);
  });
});

describe('the rows of the explorer', () => {
  const contents = projectContents({ entities: [{ id: 'e1', defKey: 'T' }], profile: {} });
  const rowsOf = (extra) => visibleRows({
    histories: [h('/now'), h('/other'), h('/gone'), h('/loading')], groupState: emptyGroupState(),
    expanded: {
      [nodeId({ kind: 'ungrouped' })]: { kind: 'ungrouped' },
      [nodeId({ kind: 'project', path: '/now' })]: { kind: 'project', path: '/now' },
      [nodeId({ kind: 'project', path: '/other' })]: { kind: 'project', path: '/other' },
      [nodeId({ kind: 'project', path: '/gone' })]: { kind: 'project', path: '/gone' },
      [nodeId({ kind: 'project', path: '/loading' })]: { kind: 'project', path: '/loading' },
    },
    loaded: { '/other': { status: 'ready', contents } },
    currentPath: '/now', currentContents: contents, missing: { '/gone': true }, ...extra,
  });
  const childrenOf = (rows, path) => rows.filter(r => r.node.path === path && r.node.kind !== 'project');

  test('every ready project has the cover as its first child, before the categories', () => {
    const rows = rowsOf();
    ['/now', '/other'].forEach((path) => {
      const kids = childrenOf(rows, path);
      expect(kids[0].node).toEqual({ kind: 'cover', path });
      expect(kids[0].level).toBe(kids[1].level);
      expect(kids[1].node.kind).toBe('category');
    });
  });

  test('a cover row is a leaf and has no selection order', () => {
    const cover = childrenOf(rowsOf(), '/other')[0];
    expect(cover.expandable).toBe(false);
    expect(cover.order).toBeUndefined();
  });

  test('a project that is missing or still loading has no cover', () => {
    const rows = rowsOf();
    expect(childrenOf(rows, '/gone')).toEqual([]);
    expect(childrenOf(rows, '/loading').map(r => r.node.kind)).toEqual(['note']);
  });
});
