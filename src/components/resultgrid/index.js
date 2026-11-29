// A read-only grid for the rows a query returned, up to 10000 rows by hundreds of columns.
//
// Props
//   columns  Column[] of lib/sqlconsole/model.js
//   rows     Cell[][], one array per row
//   view     GridView of lib/sqlconsole/grid_view.js: the columns' order and the sort. The result
//            is not changed: the selection, the menu's target, the widths and the rows given to
//            onRowMenu all name a row or a column by its place in the result, whatever is drawn
//            where
//   order    the rows top to bottom as indexes into rows (rowOrder of the view), null: as they are
//   onView   (view) => void; the headings ask for another view, the parent holds it
//   actions  {current}, set to {fitAll}: the parent can ask for the best width of every column
//   initialWidths  the widths to start from, by the column's place in the result, when the parent
//            kept those of this result from an earlier mount; else they are measured
//   onWidths (widths) => void; the widths as they are now, for the parent to keep
//   cut      null | 'rows' | 'budget': the result stops before the end; a notice says so
//   onExport (kind: 'csv' | 'xlsx') => void; the context menu offers the export when it is given
//   rowMenu  [{key, name, icon, disabled}] more items for the context menu, after a divider; the
//            grid knows nothing of what they do
//   onRowMenu (key, rowIndexes) => void; the rows of the item clicked: every row the selection
//            touches, or every row when all is selected, in the order drawn
//
// The selection is one or several rows or cells, or all (lib/sqlconsole/grid_select.js). The mouse
// makes it: a press, Cmd (Ctrl elsewhere) to add, Shift for a range, a drag for a span. A right
// click inside the selection keeps it, and the menu then acts on all of it; outside, it selects
// the row or cell it is on.

// The parent gives the grid a `key` of the result it shows. A new result is a new grid, so the
// selection, the widths and the scroll position start again and the columns and rows never change
// under a mounted grid.
import React, {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { FixedSizeList, VariableSizeGrid, areEqual } from 'react-window';
import AutoSizer from 'react-virtualized-auto-sizer';
import { ContextMenu, FormatMessage } from 'components';
import { Copy } from '../../lib/event_tool';
import { getPrefix } from '../../lib/prefixUtil';
import { displayCell, measureColumns, MIN_WIDTH } from '../../lib/sqlconsole/cells';
import {
  cellColumns, covers, holds, holdsCellIn, holdsRow, pick, rowsOf, rowsText, selectionText, shapeOf,
} from '../../lib/sqlconsole/grid_select';
import Head from './head';
import usePointer from './pointer';
import { bestWidthIn } from './fit';
import './style/index.less';

const ROW_HEIGHT = 24;
// a menu item that cannot act now is greyed; ContextMenu has no disabled items, only a style
const GREYED = { opacity: 0.45 };
const DIVIDER = {
  borderTopWidth: 1, borderTopStyle: 'solid', borderTopColor: 'rgba(128,128,128,0.3)',
};
// room at the end of the header and of the gutter for the scrollbars of the grid
const SPACE = 24;

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.grid.${id}`, data });

const classes = (...names) => names.filter(n => n).join(' ');

const titleOf = (shown) => {
  if (shown.kind === 'binary') {
    const bytes = (shown.full.length - 2) / 2;
    return tr(shown.partial ? 'binaryClipped' : 'binary', { length: shown.length, shown: bytes });
  }
  return shown.partial ? tr('textClipped', { length: shown.length, shown: shown.full.length }) : '';
};

// react-window draws every item of a render again unless the item is memoized on its props
const Cell = React.memo(({
  columnIndex, rowIndex, style, data,
}) => {
  const {
    columns, rows, view, order, selection, base, press, enter, openMenu,
  } = data;
  // what is drawn at this place is the cell of this record and this column of the result
  const row = order ? order[rowIndex] : rowIndex;
  const col = view.order[columnIndex];
  const shown = displayCell(rows[row][col], columns[col]);
  const note = titleOf(shown);
  const on = holds(selection, row, col);
  // only the cell last picked is ringed; the rest of a selection is shaded
  const focus = on && selection.kind === 'cells'
    && selection.anchor.row === row && selection.anchor.col === col;
  const target = { kind: 'cell', row, col };
  return <div
    className={classes(`${base}-cell`, `${base}-cell-${shown.kind}`, on && `${base}-cell-on`,
      focus && `${base}-cell-focus`)}
    style={{ ...style, textAlign: shown.align }}
    title={note ? `${shown.full}\n${note}` : shown.full}
    onMouseDown={e => press(e, target)}
    onMouseEnter={e => enter(e, target)}
    onContextMenu={e => openMenu(e, target)}
  >
    {shown.text}
  </div>;
}, areEqual);

// the numbers count the lines drawn, 1, 2, 3 from the top; the record on a line is another matter
const RowNumber = React.memo(({ index, style, data }) => {
  const {
    base, rowCount, order, selection, press, enter, openMenu,
  } = data;
  if (index >= rowCount) {
    return <div style={style} />;
  }
  const row = order ? order[index] : index;
  const target = { kind: 'row', row };
  // a record that holds a selected cell is marked, more lightly than a selected one
  return <div
    className={classes(`${base}-number`, holdsRow(selection, row) && `${base}-number-on`,
      holdsCellIn(selection, row) && `${base}-number-near`)}
    style={style}
    onMouseDown={e => press(e, target)}
    onMouseEnter={e => enter(e, target)}
    onContextMenu={e => openMenu(e, target)}
  >
    {index + 1}
  </div>;
}, areEqual);

const Body = ({
  width, height, base, columns, rows, view, order, onView, widths, selection, press, enter,
  openMenu, resize, fit,
}) => {
  const gridRef = useRef(null);
  const numbersRef = useRef(null);
  const headRef = useRef(null);
  const numberWidth = Math.max(40, `${rows.length}`.length * 8 + 16);
  const total = widths.reduce((sum, w) => sum + w, 0);
  // on mount the grid has measured nothing yet: a reset would only draw every cell a second time
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (mounted.current) {
      gridRef.current.resetAfterColumnIndex(0);
    }
    mounted.current = true;
  }, [widths, view.order]);
  const onScroll = ({ scrollLeft, scrollTop }) => {
    headRef.current.scrollLeft = scrollLeft;
    numbersRef.current.scrollTo(scrollTop);
  };
  const scrollBy = dx => gridRef.current.scrollTo({
    scrollLeft: Math.max(0, headRef.current.scrollLeft + dx),
  });
  // the same object while what it holds is the same, so a render that changes none of it (the
  // menu opening) draws no cell again
  const data = useMemo(() => ({
    base, columns, rows, view, order, selection, press, enter, openMenu, rowCount: rows.length,
  }), [base, columns, rows, view, order, selection, press, enter, openMenu]);
  // once per selection, not per heading drawn
  const near = useMemo(() => cellColumns(selection), [selection]);
  return <div style={{ width, height }}>
    <Head
      base={base}
      columns={columns}
      view={view}
      onView={onView}
      widths={widths}
      height={ROW_HEIGHT}
      numberWidth={numberWidth}
      width={width - numberWidth}
      total={total + SPACE}
      headRef={headRef}
      selected={!!selection && selection.kind === 'all'}
      near={near}
      press={press}
      openMenu={openMenu}
      resize={resize}
      fit={fit}
      scrollBy={scrollBy}
    />
    <div className={`${base}-main`} style={{ height: height - ROW_HEIGHT }}>
      <FixedSizeList
        ref={numbersRef}
        className={`${base}-numbers`}
        style={{ overflow: 'hidden' }}
        width={numberWidth}
        height={height - ROW_HEIGHT}
        itemCount={rows.length + 1}
        itemSize={ROW_HEIGHT}
        itemData={data}
      >
        {RowNumber}
      </FixedSizeList>
      {rows.length === 0 && <div className={`${base}-empty`}>{tr('empty')}</div>}
      <VariableSizeGrid
        ref={gridRef}
        className={`${base}-grid`}
        width={width - numberWidth}
        height={height - ROW_HEIGHT}
        columnCount={columns.length}
        rowCount={rows.length}
        columnWidth={at => widths[view.order[at]] || MIN_WIDTH}
        rowHeight={() => ROW_HEIGHT}
        itemData={data}
        onScroll={onScroll}
      >
        {Cell}
      </VariableSizeGrid>
    </div>
  </div>;
};

const ResultGrid = ({
  columns, rows, view, order, onView, actions, initialWidths, onWidths, cut, onExport, rowMenu,
  onRowMenu,
}) => {
  const base = `${getPrefix()}-resultgrid`;
  // by the column's place in the result: a moved column keeps its width
  const [widths, setWidths] = useState(() => initialWidths || measureColumns(columns, rows));
  useEffect(() => {
    onWidths && onWidths(widths);
  }, [widths]);
  const [selection, setSelection] = useState(null);
  const [menu, setMenu] = useState(null);
  const rootRef = useRef(null);
  // the drawn order, which a range is taken in
  const shape = useMemo(() => shapeOf(view, order, rows), [view.order, order, rows]);
  const { press, enter } = usePointer({ shape, selection, setSelection });
  const copy = text => Copy(text, FormatMessage.string({ id: 'copySuccess' }));
  const resize = useCallback((at, width) => setWidths(pre => pre.map(
    (w, i) => (i === at ? Math.max(MIN_WIDTH, Math.round(width)) : w))), []);
  // the widest of all the rows, which the first widths (a sample of them) are not
  const fit = useCallback((places) => {
    const best = bestWidthIn(rootRef.current);
    const fitted = new Map(places.map(at => [at, best(columns[at], rows.map(row => row[at]))]));
    setWidths(pre => pre.map((w, at) => (fitted.has(at) ? fitted.get(at) : w)));
  }, [columns, rows]);
  // the parent reaches the grid through the ref it gave, as the query tab's hostRef does
  useLayoutEffect(() => {
    if (!actions) {
      return undefined;
    }
    /* eslint-disable no-param-reassign */
    actions.current = { fitAll: () => fit(columns.map((c, at) => at)) };
    return () => {
      actions.current = null;
    };
    /* eslint-enable no-param-reassign */
  }, [actions, fit, columns]);
  const openMenu = useCallback((e, target) => {
    e.preventDefault();
    const next = covers(selection, target) ? selection : pick(null, target, {}, shape);
    setSelection(next);
    setMenu({ selection: next, position: { left: e.clientX, top: e.clientY } });
  }, [selection, shape]);
  const onKeyDown = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) {
      return;
    }
    const key = e.key.toLowerCase();
    if (key === 'a') {
      e.preventDefault();
      e.stopPropagation();
      setSelection({ kind: 'all' });
    } else if (key === 'c') {
      const text = selectionText(selection, view, order, columns, rows);
      if (text !== null) {
        e.preventDefault();
        e.stopPropagation();
        copy(text);
      }
    }
  };
  const menus = useMemo(() => {
    const kind = menu && menu.selection ? menu.selection.kind : null;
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
    (rowMenu || []).forEach((item, i) => items.push({
      key: item.key,
      name: item.name,
      icon: item.icon,
      style: { ...(i === 0 ? DIVIDER : {}), ...(item.disabled ? GREYED : {}) },
    }));
    return items;
  }, [menu, onExport, rowMenu]);
  const menuClick = (e, item) => {
    const picked = menu.selection;
    if (item.key === 'copyCell') {
      copy(selectionText(picked, view, order, columns, rows));
    } else if (item.key === 'copyRow') {
      copy(rowsText(picked, view, order, rows));
    } else if (item.key === 'copyAll') {
      copy(selectionText({ kind: 'all' }, view, order, columns, rows));
    } else if ((rowMenu || []).some(own => own.key === item.key)) {
      onRowMenu(item.key, rowsOf(picked, shape));
    } else {
      onExport(item.key);
    }
    rootRef.current.focus();
  };
  return <div
    ref={rootRef}
    className={base}
    tabIndex={0}
    onKeyDown={onKeyDown}
  >
    <div className={`${base}-body`}>
      <AutoSizer>
        {({ width, height }) => <Body
          width={width}
          height={height}
          base={base}
          columns={columns}
          rows={rows}
          view={view}
          order={order}
          onView={onView}
          widths={widths}
          selection={selection}
          press={press}
          enter={enter}
          openMenu={openMenu}
          resize={resize}
          fit={fit}
        />}
      </AutoSizer>
    </div>
    {cut && <div className={`${base}-cut`}>
      {tr(cut === 'rows' ? 'cutRows' : 'cutBudget', { count: rows.length })}
    </div>}
    <ContextMenu menus={menus} position={menu ? menu.position : undefined} menuClick={menuClick} />
  </div>;
};

export default React.memo(ResultGrid);
