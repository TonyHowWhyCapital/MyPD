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
//   initialSelection, initialScroll  the selection and the scroll position ({left, top}) to start
//            from, kept by the parent from an earlier mount of the same result; a grid given either
//            takes the focus, as the user came back to it, so Cmd+C copies the selection at once
//   onSelection (selection) => void, onScrollAt ({left, top}) => void: as they are now, to keep
//   cut      null | 'rows' | 'budget': the result stops before the end; a notice says so
//   onExport (kind: 'csv' | 'xlsx') => void; the context menu offers the export when it is given
//   rowMenu  [{key, name, icon, disabled}] more items for the context menu, after a divider under
//            one item "copy as SQL"; the grid knows nothing of what they do
//   onRowMenu (key, rowIndexes) => void; the rows of the item clicked: every row the selection
//            touches, or every row when all is selected, in the order drawn
//
// The selection is one or several rows or cells, or all (lib/sqlconsole/grid_select.js). The mouse
// makes it: a press, Cmd (Ctrl elsewhere) to add, Shift for a range, a drag for a span. The context
// menu (menu.js) acts on the selection, or on a column from its heading.

// The parent gives the grid a `key` of the result it shows. A new result is a new grid, so the
// selection, the widths and the scroll position start again (unless the parent kept them) and the
// columns and rows never change under a mounted grid.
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
  cellColumns, holds, holdsCellIn, holdsRow, selectionText, shapeOf,
} from '../../lib/sqlconsole/grid_select';
import Head from './head';
import usePointer from './pointer';
import useGridMenu from './menu';
import { bestWidthIn } from './fit';
import './style/index.less';

const ROW_HEIGHT = 24;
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
  openMenu, openHeadMenu, resize, fit, initialScroll, onScrollAt,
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
  // the header and the numbers follow the grid; a grid that starts scrolled tells them on mount
  const onScroll = ({ scrollLeft, scrollTop }) => {
    headRef.current.scrollLeft = scrollLeft;
    numbersRef.current.scrollTo(scrollTop);
    onScrollAt && onScrollAt({ left: scrollLeft, top: scrollTop });
  };
  const start = initialScroll || { left: 0, top: 0 };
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
      openHeadMenu={openHeadMenu}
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
        initialScrollOffset={start.top}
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
        initialScrollLeft={start.left}
        initialScrollTop={start.top}
        itemData={data}
        onScroll={onScroll}
      >
        {Cell}
      </VariableSizeGrid>
    </div>
  </div>;
};

const ResultGrid = ({
  columns, rows, view, order, onView, actions, initialWidths, onWidths, initialSelection,
  onSelection, initialScroll, onScrollAt, cut, onExport, rowMenu, onRowMenu,
}) => {
  const base = `${getPrefix()}-resultgrid`;
  // by the column's place in the result: a moved column keeps its width
  const [widths, setWidths] = useState(() => initialWidths || measureColumns(columns, rows));
  useEffect(() => {
    onWidths && onWidths(widths);
  }, [widths]);
  const [selection, setSelection] = useState(initialSelection || null);
  useEffect(() => {
    onSelection && onSelection(selection);
  }, [selection]);
  const rootRef = useRef(null);
  useEffect(() => {
    if (initialSelection !== undefined || initialScroll !== undefined) {
      rootRef.current.focus();
    }
  }, []);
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
  const {
    menu, menus, openMenu, openHeadMenu, menuClick,
  } = useGridMenu({
    columns,
    rows,
    view,
    order,
    onView,
    shape,
    selection,
    setSelection,
    fit,
    copy,
    focus: () => rootRef.current.focus(),
    onExport,
    rowMenu,
    onRowMenu,
  });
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
          openHeadMenu={openHeadMenu}
          resize={resize}
          fit={fit}
          initialScroll={initialScroll}
          onScrollAt={onScrollAt}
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
