// A read-only grid for the rows a query returned, up to 10000 rows by hundreds of columns.
//
// Props
//   columns  Column[] of lib/sqlconsole/model.js
//   rows     Cell[][], one array per row
//   cut      null | 'rows' | 'budget': the result stops before the end; a notice says so
//   onExport (kind: 'csv' | 'xlsx') => void; the context menu offers the export when it is given
//   rowMenu  [{key, name, icon, disabled}] more items for the context menu, after a divider; the
//            grid knows nothing of what they do
//   onRowMenu (key, rowIndexes) => void; the rows of the item clicked: the row or cell under the
//            pointer, or every row for the corner
//
// The parent gives the grid a `key` of the result it shows. A new result is a new grid, so the
// selection, the widths and the scroll position start again and props never change under a
// mounted grid.
import React, {
  useCallback, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { FixedSizeList, VariableSizeGrid } from 'react-window';
import AutoSizer from 'react-virtualized-auto-sizer';
import { ContextMenu, FormatMessage } from 'components';
import { Copy } from '../../lib/event_tool';
import { getPrefix } from '../../lib/prefixUtil';
import {
  clampSelection, displayCell, measureColumns, selectionText, resultText, rowText, cellText,
  MIN_WIDTH,
} from '../../lib/sqlconsole/cells';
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

const selectedIn = (selection, row, col) => !!selection && (selection.kind === 'all'
  || (selection.kind === 'row' && selection.row === row)
  || (selection.kind === 'cell' && selection.row === row && selection.col === col));

const Cell = ({
  columnIndex, rowIndex, style, data,
}) => {
  const {
    columns, rows, selection, base, select, openMenu,
  } = data;
  const shown = displayCell(rows[rowIndex][columnIndex], columns[columnIndex]);
  const note = titleOf(shown);
  const on = selectedIn(selection, rowIndex, columnIndex);
  return <div
    className={classes(`${base}-cell`, `${base}-cell-${shown.kind}`, on && `${base}-cell-on`,
      on && selection.kind === 'cell' && `${base}-cell-focus`)}
    style={{ ...style, textAlign: shown.align }}
    title={note ? `${shown.full}\n${note}` : shown.full}
    onClick={() => select({ kind: 'cell', row: rowIndex, col: columnIndex })}
    onContextMenu={e => openMenu(e, { kind: 'cell', row: rowIndex, col: columnIndex })}
  >
    {shown.text}
  </div>;
};

const RowNumber = ({ index, style, data }) => {
  const { base, rowCount, selection, select, openMenu } = data;
  if (index >= rowCount) {
    return <div style={style} />;
  }
  const on = !!selection && (selection.kind === 'all'
    || (selection.kind === 'row' && selection.row === index));
  return <div
    className={classes(`${base}-number`, on && `${base}-number-on`)}
    style={style}
    onClick={() => select({ kind: 'row', row: index })}
    onContextMenu={e => openMenu(e, { kind: 'row', row: index })}
  >
    {index + 1}
  </div>;
};

const Body = ({
  width, height, base, columns, rows, widths, selection, select, openMenu, resize,
}) => {
  const gridRef = useRef(null);
  const numbersRef = useRef(null);
  const headRef = useRef(null);
  const numberWidth = Math.max(40, `${rows.length}`.length * 8 + 16);
  const total = widths.reduce((sum, w) => sum + w, 0);
  useLayoutEffect(() => {
    gridRef.current.resetAfterColumnIndex(0);
  }, [widths]);
  const onScroll = ({ scrollLeft, scrollTop }) => {
    headRef.current.scrollLeft = scrollLeft;
    numbersRef.current.scrollTo(scrollTop);
  };
  const drag = (e, at) => {
    e.preventDefault();
    e.stopPropagation();
    const from = e.clientX;
    const start = widths[at];
    const move = ev => resize(at, start + ev.clientX - from);
    const stop = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', stop);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', stop);
  };
  const data = { base, columns, rows, selection, select, openMenu, rowCount: rows.length };
  return <div style={{ width, height }}>
    <div className={`${base}-top`} style={{ height: ROW_HEIGHT }}>
      <div
        className={classes(`${base}-corner`, selection && selection.kind === 'all' && `${base}-number-on`)}
        style={{ width: numberWidth }}
        onClick={() => select({ kind: 'all' })}
        onContextMenu={e => openMenu(e, { kind: 'all' })}
      >
        #
      </div>
      <div ref={headRef} className={`${base}-head`} style={{ width: width - numberWidth }}>
        <div className={`${base}-head-row`} style={{ width: total + SPACE }}>
          {columns.map((c, at) => <div
            key={`${at}:${c.name}`}
            className={`${base}-head-cell`}
            style={{ width: widths[at] }}
            title={c.typeName ? `${c.name} (${c.typeName})` : c.name}
          >
            <span>{c.name}</span>
            <i className={`${base}-resizer`} onMouseDown={e => drag(e, at)} />
          </div>)}
        </div>
      </div>
    </div>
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
        columnWidth={at => widths[at] || MIN_WIDTH}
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
  columns, rows, cut, onExport, rowMenu, onRowMenu,
}) => {
  const base = `${getPrefix()}-resultgrid`;
  const [widths, setWidths] = useState(() => measureColumns(columns, rows));
  const [picked, setPicked] = useState(null);
  const [menu, setMenu] = useState(null);
  const rootRef = useRef(null);
  const selection = clampSelection(picked, rows.length, columns.length);
  const copy = text => Copy(text, FormatMessage.string({ id: 'copySuccess' }));
  const resize = useCallback((at, width) => setWidths(pre => pre.map(
    (w, i) => (i === at ? Math.max(MIN_WIDTH, Math.round(width)) : w))), []);
  const openMenu = useCallback((e, target) => {
    e.preventDefault();
    setPicked(target);
    setMenu({ target, position: { left: e.clientX, top: e.clientY } });
  }, []);
  const onKeyDown = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) {
      return;
    }
    const key = e.key.toLowerCase();
    if (key === 'a') {
      e.preventDefault();
      e.stopPropagation();
      setPicked({ kind: 'all' });
    } else if (key === 'c') {
      const text = selectionText(selection, columns, rows);
      if (text !== null) {
        e.preventDefault();
        e.stopPropagation();
        copy(text);
      }
    }
  };
  const menus = useMemo(() => {
    const target = menu ? menu.target : {};
    const items = [];
    if (target.kind === 'cell') {
      items.push({ key: 'copyCell', name: tr('copyCell'), icon: 'fa-files-o' });
    }
    if (target.kind === 'cell' || target.kind === 'row') {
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
    const { target } = menu;
    if (item.key === 'copyCell') {
      copy(cellText(rows[target.row][target.col]));
    } else if (item.key === 'copyRow') {
      copy(rowText(rows[target.row]));
    } else if (item.key === 'copyAll') {
      copy(resultText(columns, rows));
    } else if ((rowMenu || []).some(own => own.key === item.key)) {
      onRowMenu(item.key, target.kind === 'all' ? rows.map((row, at) => at) : [target.row]);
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
          widths={widths}
          selection={selection}
          select={setPicked}
          openMenu={openMenu}
          resize={resize}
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
