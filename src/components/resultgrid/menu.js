// The result grid's one context menu, for the selection or for a column. A right click on a cell,
// a row number or the corner opens it for the selection: inside the selection it keeps it, outside
// it selects the place clicked. A right click on a heading opens it for that column and leaves the
// selection as it is. Every item names a row or a column by its place in the result.
import { useCallback, useMemo, useState } from 'react';
import { FormatMessage } from 'components';
import { setSort } from '../../lib/grid_util';
import {
  columnCells, covers, pick, rowsOf, rowsText, selectionText,
} from '../../lib/sqlconsole/grid_select';
import { isMoved, plainView } from '../../lib/sqlconsole/grid_view';

// a menu item that cannot act now is greyed; ContextMenu has no disabled items, only a style
const GREYED = { opacity: 0.45 };
const DIVIDER = {
  borderTopWidth: 1, borderTopStyle: 'solid', borderTopColor: 'rgba(128,128,128,0.3)',
};

const tr = id => FormatMessage.string({ id: `sqlConsole.grid.${id}` });
const headTr = id => FormatMessage.string({ id: `resultGrid.head.${id}` });

// the parent's items (the eight "copy as SQL" forms) under one item, which is greyed when none of
// them can act
const COPY_AS_SQL = 'copyAsSql';

const selectionItems = (selection, onExport, rowMenu) => {
  const kind = selection ? selection.kind : null;
  const items = [];
  if (kind === 'cells') {
    items.push({ key: 'copyCell', name: tr('copyCell'), icon: 'fa-files-o' });
  }
  if (kind === 'cells' || kind === 'rows') {
    items.push({ key: 'copyRow', name: tr('copyRow'), icon: 'fa-list' });
  }
  items.push({ key: 'copyAll', name: tr('copyAll'), icon: 'fa-table' });
  if (onExport) {
    items.push({ key: 'csv', name: tr('exportCsv'), icon: 'fa-file-text-o' });
    items.push({ key: 'xlsx', name: tr('exportXlsx'), icon: 'fa-file-excel-o' });
  }
  if (rowMenu && rowMenu.length > 0) {
    items.push({
      key: COPY_AS_SQL,
      name: FormatMessage.string({ id: 'resultGrid.copyAsSql' }),
      icon: 'fa-files-o',
      style: { ...DIVIDER, ...(rowMenu.every(item => item.disabled) ? GREYED : {}) },
      children: rowMenu.map(item => ({
        key: item.key, name: item.name, icon: item.icon, style: item.disabled ? GREYED : undefined,
      })),
    });
  }
  return items;
};

// each item only where it can act; a line between the sort, the selection and the widths
const headItems = (at, view, rowCount) => {
  const sort = view.sorts.find(s => s.key === at);
  const groups = [
    [
      (!sort || sort.dir !== 'asc') && { key: 'sortAsc', icon: 'fa-sort-amount-asc' },
      (!sort || sort.dir !== 'desc') && { key: 'sortDesc', icon: 'fa-sort-amount-desc' },
      sort && { key: 'unsort', icon: 'fa-times' },
      view.sorts.length > 0 && { key: 'clearSorts', icon: 'fa-eraser' },
    ],
    [
      rowCount > 0 && { key: 'selectColumn', icon: 'fa-columns' },
      { key: 'copyName', icon: 'fa-files-o' },
    ],
    [
      { key: 'fitColumn', icon: 'fa-arrows-h' },
      { key: 'fitAll', icon: 'fa-arrows-h' },
      isMoved(view) && { key: 'reset', icon: 'fa-undo' },
    ],
  ];
  return groups.reduce((items, group) => {
    const shown = group.filter(item => item);
    return items.concat(shown.map((item, i) => ({
      ...item,
      name: headTr(item.key),
      style: i === 0 && items.length > 0 ? DIVIDER : undefined,
    })));
  }, []);
};

/**
 * @param {{columns: Object[], rows: Array[], view: Object, order: number[]|null, onView: Function,
 *   shape: Object, selection: Object|null, setSelection: Function, fit: Function,
 *   copy: (text: string) => void, focus: () => void, onExport: Function, rowMenu: Object[],
 *   onRowMenu: Function}} grid  what the grid holds and does, as ResultGrid takes it
 * @returns {{menu: Object|null, menus: Object[], openMenu: Function, openHeadMenu: Function,
 *   menuClick: Function}}
 *   menu: {kind: 'selection', selection, position} | {kind: 'head', at, position} | null;
 *   openMenu(event, target): on a cell, a row number or the corner; openHeadMenu(event, at): on
 *   the heading of the column at that place of the result
 */
const useGridMenu = ({
  columns, rows, view, order, onView, shape, selection, setSelection, fit, copy, focus, onExport,
  rowMenu, onRowMenu,
}) => {
  const [menu, setMenu] = useState(null);
  const openMenu = useCallback((e, target) => {
    e.preventDefault();
    const next = covers(selection, target) ? selection : pick(null, target, {}, shape);
    setSelection(next);
    setMenu({ kind: 'selection', selection: next, position: { left: e.clientX, top: e.clientY } });
  }, [selection, shape, setSelection]);
  const openHeadMenu = useCallback((e, at) => {
    e.preventDefault();
    setMenu({ kind: 'head', at, position: { left: e.clientX, top: e.clientY } });
  }, []);
  const menus = useMemo(() => {
    if (menu && menu.kind === 'head') {
      return headItems(menu.at, view, rows.length);
    }
    return selectionItems(menu && menu.selection, onExport, rowMenu);
  }, [menu, view, rows, onExport, rowMenu]);
  const headClick = (key, at) => {
    const act = {
      sortAsc: () => onView({ ...view, sorts: setSort(view.sorts, at, 'asc') }),
      sortDesc: () => onView({ ...view, sorts: setSort(view.sorts, at, 'desc') }),
      unsort: () => onView({ ...view, sorts: setSort(view.sorts, at, null) }),
      clearSorts: () => onView({ ...view, sorts: [] }),
      selectColumn: () => setSelection(columnCells(shape, at)),
      copyName: () => copy(columns[at].name),
      fitColumn: () => fit([at]),
      fitAll: () => fit(columns.map((c, place) => place)),
      reset: () => onView({ ...view, order: plainView(columns.length).order }),
    }[key];
    act && act();
  };
  const selectionClick = (key, picked) => {
    if (key === 'copyCell') {
      copy(selectionText(picked, view, order, columns, rows));
    } else if (key === 'copyRow') {
      copy(rowsText(picked, view, order, rows));
    } else if (key === 'copyAll') {
      copy(selectionText({ kind: 'all' }, view, order, columns, rows));
    } else if ((rowMenu || []).some(own => own.key === key)) {
      onRowMenu(key, rowsOf(picked, shape));
    } else {
      onExport(key);
    }
  };
  const menuClick = (e, item) => {
    if (menu.kind === 'head') {
      headClick(item.key, menu.at);
    } else {
      selectionClick(item.key, menu.selection);
    }
    focus();
  };
  return {
    menu, menus, openMenu, openHeadMenu, menuClick,
  };
};

export default useGridMenu;
