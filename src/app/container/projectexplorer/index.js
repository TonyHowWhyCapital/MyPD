import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ContextMenu, FormatMessage, Icon, Message, Modal } from 'components';
import { getPrefix } from '../../../lib/prefixUtil';
import {
  readJsonPromise, fileExists, getUiState, setUiState, showFileInFolder, dirSplicing, dirname,
} from '../../../lib/middle';
import { transformationData } from '../../../lib/datasource_util';
import { isPdmFile } from '../../../lib/pdm';
import {
  normalizeGroupState, addGroup, renameGroup, removeGroup, moveProject, projectContents,
  emptySelection, selectItem, isSelected, copySelection, hasCopySelection, resolveDrop, renameMembership,
} from '../../../lib/project_explorer';
import { visibleRows, nodeId } from './rows';
import TreeRow from './TreeRow';
import { askGroupName, askGroup, askProjectName } from './dialogs';
import { switchProject, reopenProject, afterUnsavedChoice } from './switchProject';
import { projectSuffix } from '../../../../profile';
import './style/index.less';

const GROUPS_KEY = 'projectGroups';
const t = (id, data) => FormatMessage.string({ id: `projectExplorer.${id}`, data });
const menuItem = (key, icon) => ({ key, icon, name: t(`menu.${key}`) });

const initialExpanded = (histories, groupState, currentPath) => {
  const expanded = {};
  groupState.groups.forEach((g) => { expanded[nodeId({ kind: 'group', id: g.id })] = { kind: 'group', id: g.id }; });
  expanded[nodeId({ kind: 'ungrouped' })] = { kind: 'ungrouped' };
  if (currentPath) expanded[nodeId({ kind: 'project', path: currentPath })] = { kind: 'project', path: currentPath };
  return expanded;
};

// `onCopy({ path, dataSource, selection })` is the seam for copying from another project into the
// current one. Without it the copy entries stay out of the menus. `onRename(newData, oldData, dataInfo)`
// is the rename action of the home page; without it (read-only mode) projects cannot be renamed.
export default React.memo(({
  prefix, config, dataSource, projectInfo, saveProject, close, open, updateHistory, showModel,
  openItem, openCover, openCompare, onCopy, onRename, active = true,
}) => {
  const currentPrefix = getPrefix(prefix);
  const histories = config?.data?.[0]?.projectHistories || [];
  const [groupState, setGroupState] = useState(() => normalizeGroupState(getUiState(GROUPS_KEY, null)));
  const [expanded, setExpanded] = useState(() => initialExpanded(histories, groupState, projectInfo));
  const [loaded, setLoaded] = useState({});
  const [selection, setSelection] = useState(emptySelection);
  const [menu, setMenu] = useState({ menus: [], position: { left: 0, top: 0 }, target: null });
  const [stamp, setStamp] = useState(0);
  // a project row being dragged, and the group it would land in (null when it cannot drop there)
  const [drag, setDrag] = useState({ path: '', over: null });
  const groupStateRef = useRef(groupState);
  groupStateRef.current = groupState;
  // a rename is finished when the recent list holds the new path
  const pendingRename = useRef(null);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const tokens = useRef({});
  const live = useRef(true);
  const dataSourceRef = useRef(dataSource);
  dataSourceRef.current = dataSource;
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    const pending = pendingRename.current;
    if (pending && histories.some(h => h.path === pending.newPath)) {
      pendingRename.current = null;
      pending.after();
    }
  }, [histories]);

  const currentContents = useMemo(() => projectContents(dataSource), [dataSource]);
  const missing = useMemo(() => histories.reduce((p, h) => (
    h.path !== projectInfo && !fileExists(h.path) ? { ...p, [h.path]: true } : p
  ), {}), [histories, projectInfo, stamp]);
  // the workspace keeps every strip tab mounted, so a hidden panel builds no rows
  const rows = !active ? [] : visibleRows({
    histories, groupState, expanded, loaded, currentPath: projectInfo, currentContents, missing,
  });

  const changeGroups = (next) => {
    setUiState(GROUPS_KEY, next);
    setGroupState(next);
  };
  const loadProject = (path) => {
    const token = (tokens.current[path] || 0) + 1;
    tokens.current[path] = token;
    const finish = (state) => {
      if (live.current && tokens.current[path] === token) setLoaded(p => ({ ...p, [path]: state }));
    };
    if (isPdmFile(path)) {
      finish({ status: 'pdm' });
      return;
    }
    setLoaded(p => ({ ...p, [path]: { status: 'loading' } }));
    readJsonPromise(path).then((data) => {
      if (!data || !data.version) throw new Error('not a project');
      const transformed = transformationData(data);
      finish({ status: 'ready', contents: projectContents(transformed), dataSource: transformed });
    }).catch(() => finish({ status: 'error' }));
  };
  const toggle = (row) => {
    const { node } = row;
    if (expandedRef.current[row.id]) {
      setExpanded((p) => { const { [row.id]: gone, ...rest } = p; return rest; });
      if (node.kind === 'project') {
        tokens.current[node.path] = (tokens.current[node.path] || 0) + 1;
        setLoaded((p) => { const { [node.path]: gone, ...rest } = p; return rest; });
      }
    } else {
      setExpanded(p => ({ ...p, [row.id]: node }));
      if (node.kind === 'project' && node.path !== projectInfo) loadProject(node.path);
    }
  };
  const refresh = () => {
    setStamp(s => s + 1);
    setLoaded({});
    setSelection(emptySelection());
    setExpanded(p => Object.keys(p).reduce((out, id) => (
      p[id].kind === 'group' || p[id].kind === 'ungrouped' ? { ...out, [id]: p[id] } : out
    ), {}));
  };

  const doSwitch = path => switchProject({
    path, dataSource: dataSourceRef.current, saveProject, close, open,
  });
  const newGroup = () => askGroupName(groupState, '', '', t('newGroup'), (name) => {
    const next = addGroup(groupState, name);
    const group = next.groups[next.groups.length - 1];
    setExpanded(p => ({ ...p, [nodeId({ kind: 'group', id: group.id })]: { kind: 'group', id: group.id } }));
    changeGroups(next);
  });
  const removeFromList = history => Modal.confirm({
    title: FormatMessage.string({ id: 'home.removeHistoryTitle' }),
    message: FormatMessage.string({ id: 'home.removeHistoryConfirm', data: { name: history.name || history.path } }),
    onOk: () => {
      updateHistory('remove', history);
      changeGroups(moveProject(groupState, history.path, ''));
    },
  });

  const renameProjectRow = (row) => {
    const { path } = row.node;
    const fileOf = name => dirSplicing(dirname(path), `${name}.${projectSuffix}.json`);
    askProjectName(row.name, fileOf, (name) => {
      const run = () => readJsonPromise(path).then((data) => {
        const oldData = { ...data, path: dirname(path) };
        const newPath = fileOf(name);
        const pending = {
          newPath,
          after: () => {
            changeGroups(renameMembership(groupStateRef.current, path, newPath));
            if (row.current) {
              reopenProject({ path: newPath, close, open });
              return;
            }
            const stale = nodeId({ kind: 'project', path });
            setLoaded(p => { const { [path]: gone, ...rest } = p; return rest; });
            setExpanded(p => { const { [stale]: gone, ...rest } = p; return rest; });
          },
        };
        pendingRename.current = pending;
        // a refused rename leaves the recent list as it is, so the wait must not outlive it
        setTimeout(() => { if (pendingRename.current === pending) pendingRename.current = null; }, 20000);
        onRename({ ...oldData, name }, oldData, { ...row.history, path });
      }).catch(() => Message.error({ title: t('loadFail') }));
      if (row.current) {
        afterUnsavedChoice({
          dataSource: dataSourceRef.current,
          saveProject,
          titleId: 'renameProjectTitle',
          textId: 'renameUnsaved',
          saveId: 'saveAndRename',
          withoutId: 'renameWithout',
        }, run);
      } else {
        run();
      }
    });
  };

  const contentsOf = path => (path === projectInfo ? currentContents : (loaded[path] || {}).contents);
  const copyTo = (path, scope) => {
    const contents = contentsOf(path);
    if (!contents) return;
    const picked = copySelection(contents, selection, path, scope);
    if (!hasCopySelection(picked)) return;
    onCopy({ path, dataSource: (loaded[path] || {}).dataSource, selection: picked });
  };
  const copyScope = (node) => {
    if (node.kind === 'project') return { kind: 'project' };
    return node.kind === 'category' ? { kind: 'category', key: node.key } : { kind: 'selection' };
  };

  const menusFor = (row) => {
    const { node } = row;
    const copyEntry = onCopy ? [menuItem('copyTo', 'fa-clone')] : [];
    switch (node.kind) {
      case 'group': return [menuItem('renameGroup', 'fa-pencil'), menuItem('deleteGroup', 'fa-trash-o')];
      case 'ungrouped': return [menuItem('newGroup', 'fa-plus')];
      case 'project': {
        const entries = [];
        if (!row.missing) entries.push(menuItem('open', 'fa-external-link'));
        if (!row.current && !row.missing && !isPdmFile(node.path)) entries.push(menuItem('compare', 'fa-exchange'));
        if (onRename && !row.missing && !isPdmFile(node.path)) entries.push(menuItem('renameProject', 'fa-pencil'));
        entries.push(menuItem('moveTo', 'fa-folder-o'));
        if (!row.missing) entries.push(menuItem('showInFolder', 'fa-folder-open-o'));
        if (!row.current && onCopy && !row.missing) entries.push(...copyEntry);
        if (!row.current) entries.push(menuItem('removeFromList', 'fa-trash-o'));
        return entries;
      }
      case 'cover':
        return node.path === projectInfo ? [] : [menuItem('switchHere', 'fa-external-link')];
      case 'category':
      case 'item':
        return node.path === projectInfo ? [] : [menuItem('switchHere', 'fa-external-link'), ...copyEntry];
      default: return [];
    }
  };
  const showMenu = (e, menus, target) => {
    e.preventDefault();
    e.stopPropagation();
    if (menus.length) setMenu({ menus, position: { left: e.clientX, top: e.clientY }, target });
  };
  const onRowContextMenu = (e, row) => {
    const { node } = row;
    if (node.kind === 'item' && node.path !== projectInfo
      && !isSelected(selection, node.path, node.category, node.id)) {
      setSelection(selectItem(selection, node.path, node.category, node.id, row.order, 'single'));
    }
    showMenu(e, menusFor(row), row);
  };
  const onMenuClick = (e, m) => {
    if (m.key === 'newGroup') {
      newGroup();
      return;
    }
    const row = menu.target;
    if (!row) return;
    const { node } = row;
    switch (m.key) {
      case 'renameGroup': {
        const group = groupState.groups.find(g => g.id === node.id);
        askGroupName(groupState, node.id, group.name, t('renameTitle'), name => changeGroups(renameGroup(groupState, node.id, name)));
        break;
      }
      case 'deleteGroup': {
        const group = groupState.groups.find(g => g.id === node.id);
        Modal.confirm({
          title: t('deleteGroupTitle'),
          message: t('deleteGroupConfirm', { name: group.name }),
          onOk: () => changeGroups(removeGroup(groupState, node.id)),
        });
        break;
      }
      case 'open':
        if (row.current) showModel();
        else doSwitch(node.path);
        break;
      case 'switchHere': doSwitch(node.path); break;
      case 'compare': openCompare(node.path); break;
      case 'renameProject': renameProjectRow(row); break;
      case 'moveTo':
        askGroup(groupState.groups, groupState.membership[node.path] || '',
          groupId => changeGroups(moveProject(groupState, node.path, groupId)));
        break;
      case 'showInFolder':
        if (fileExists(node.path)) showFileInFolder(node.path);
        else Message.error({ title: t('fileMissing', { path: node.path }) });
        break;
      case 'removeFromList': removeFromList(row.history); break;
      case 'copyTo': copyTo(node.path, copyScope(node)); break;
      default: break;
    }
  };

  const onRowDragStart = (e, row) => {
    if (row.node.kind !== 'project') {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', row.node.path);
    setDrag({ path: row.node.path, over: null });
  };
  const onRowDragEnd = () => setDrag({ path: '', over: null });
  const onRowDragOver = (e, row) => {
    if (!drag.path) return;
    const { allowed, groupId } = resolveDrop(groupState, drag.path, row.node);
    e.dataTransfer.dropEffect = allowed ? 'move' : 'none';
    if (allowed) e.preventDefault();
    const over = allowed ? groupId : null;
    if (over !== drag.over) setDrag({ path: drag.path, over });
  };
  const onRowDrop = (e, row) => {
    if (!drag.path) return;
    const { allowed, groupId } = resolveDrop(groupState, drag.path, row.node);
    e.preventDefault();
    if (allowed) changeGroups(moveProject(groupState, drag.path, groupId));
    setDrag({ path: '', over: null });
  };
  const isDropTarget = (node) => {
    if (drag.over === null) return false;
    if (node.kind === 'group') return node.id === drag.over;
    return node.kind === 'ungrouped' && drag.over === '';
  };

  const onRowClick = (e, row) => {
    const { node } = row;
    if (node.kind === 'item') {
      if (node.path !== projectInfo) {
        let mode = 'single';
        if (e.ctrlKey || e.metaKey) mode = 'toggle';
        else if (e.shiftKey) mode = 'range';
        setSelection(selectItem(selection, node.path, node.category, node.id, row.order, mode));
      }
    } else if (node.kind !== 'project' && row.expandable) {
      toggle(row);
    }
  };
  const onRowDoubleClick = (e, row) => {
    const { node } = row;
    if (node.kind === 'project') {
      if (row.current) showModel();
      else doSwitch(node.path);
    } else if (node.kind === 'cover' && node.path === projectInfo) {
      openCover();
    } else if (node.kind === 'item' && node.path === projectInfo) {
      openItem(node.category, node.id);
    }
  };

  if (!active) return null;
  return <div className={`${currentPrefix}-project-explorer`}>
    <div className={`${currentPrefix}-home-menu-header`}>
      <span className={`${currentPrefix}-home-menu-header-title`}>{t('title')}</span>
      <span className={`${currentPrefix}-home-menu-header-opt`}>
        <span className={`${currentPrefix}-project-explorer-header-action`} onClick={newGroup}>
          <Icon type='fa-plus' />{t('newGroup')}
        </span>
        <span className={`${currentPrefix}-project-explorer-header-action`} title={t('refresh')} onClick={refresh}>
          <Icon type='fa-refresh' />
        </span>
      </span>
    </div>
    <div
      className={`${currentPrefix}-project-explorer-tree`}
      onContextMenu={e => showMenu(e, [menuItem('newGroup', 'fa-plus')], null)}
      onDragLeave={(e) => {
        if (drag.over !== null && !e.currentTarget.contains(e.relatedTarget)) setDrag({ path: drag.path, over: null });
      }}
    >
      {rows.map(row => <TreeRow
        key={row.id}
        currentPrefix={currentPrefix}
        row={row}
        selected={row.node.kind === 'item' && isSelected(selection, row.node.path, row.node.category, row.node.id)}
        dragging={row.node.kind === 'project' && row.node.path === drag.path}
        dropTarget={isDropTarget(row.node)}
        onDragStart={onRowDragStart}
        onDragEnd={onRowDragEnd}
        onDragOver={onRowDragOver}
        onDrop={onRowDrop}
        onToggle={toggle}
        onClick={onRowClick}
        onDoubleClick={onRowDoubleClick}
        onContextMenu={onRowContextMenu}
      />)}
    </div>
    <ContextMenu menuClick={onMenuClick} menus={menu.menus} position={menu.position} />
  </div>;
});
