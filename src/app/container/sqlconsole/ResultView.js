// One result set: its row count, the buttons that export or copy all of it, and the grid. The
// buttons and the context menu of the grid do the same thing, and write what the grid shows.
//
// The result is never changed. How it is shown is a GridView (the order of the columns and the
// sort) held here, since the bar needs it too: the export and the copy write the rows sorted and
// the columns in the shown order, and the bar undoes the sort and the move.
import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  Button, Download, FormatMessage, Icon, Message,
} from 'components';
import ResultGrid from '../../../components/resultgrid';
import { Copy } from '../../../lib/event_tool';
import { exportMatrix, resultText } from '../../../lib/sqlconsole/cells';
import {
  isMoved, plainView, rowOrder, shownColumns, shownRows,
} from '../../../lib/sqlconsole/grid_view';
import { toCsv, toXlsx } from '../../../lib/grid_export';
import { getPrefix } from '../../../lib/prefixUtil';
import useRowMenu from './useRowMenu';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.result.${id}`, data });
const gridTr = id => FormatMessage.string({ id: `gridView.${id}` });

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// a link of the bar acts on the grid and leaves the focus there, so Cmd+C still copies the
// selection after it
const keepFocus = e => e.preventDefault();

/**
 * @param {{item: {no: number, columns: Object[], rows: Array[], cut: string|null}, plan: Object,
 *   unit: number, at: number, count: number|null, catalogRef: {current: Object},
 *   kept: {view: Object, widths: number[], selection: Object|null,
 *     scroll: {left: number, top: number}}|undefined,
 *   onKeep: (no: number, patch: Object) => void}} props
 *   item: one `rows` item of lib/sqlconsole/model.js; unit, at, count: the unit it came from and
 *   where it stands among that unit's result sets (count null: the unit was cut short);
 *   catalogRef: the tab's catalog target and shell, read when an item is clicked;
 *   kept: how this result was left when it was last shown, to start from; onKeep: tells the
 *   panel how it is now, since the view is unmounted when another tab of the panel is shown
 */
const ResultView = ({
  item, plan, unit, at, count, catalogRef, kept, onKeep,
}) => {
  const base = `${getPrefix()}-sqlconsole-result`;
  const {
    no, columns, rows, cut,
  } = item;
  const [view, setView] = useState(() => (kept && kept.view) || plainView(columns.length));
  useEffect(() => {
    onKeep && onKeep(no, { view });
  }, [view]);
  const onWidths = useCallback(widths => onKeep && onKeep(no, { widths }), [onKeep, no]);
  const onSelection = useCallback(selection => onKeep && onKeep(no, { selection }), [onKeep, no]);
  const onScrollAt = useCallback(scroll => onKeep && onKeep(no, { scroll }), [onKeep, no]);
  // sorting is done once per sort, not per render
  const order = useMemo(() => rowOrder(view.sorts, columns, rows), [view.sorts, columns, rows]);
  const actions = useRef(null);
  const onExport = useCallback((kind) => {
    const name = tr('fileName', { no });
    const matrix = exportMatrix(shownColumns(view, columns), shownRows(view, rows, order));
    if (kind === 'csv') {
      Download([toCsv(matrix)], 'text/csv;charset=utf-8', `${name}.csv`);
    } else {
      Download([toXlsx(matrix, name)], XLSX, `${name}.xlsx`);
    }
    Message.success({ title: tr('exported', { count: rows.length }) });
  }, [item, view, order]);
  const { rowMenu, onRowMenu } = useRowMenu({
    item, plan, unit, at, count, catalogRef,
  });
  const copyAll = () => Copy(
    resultText(shownColumns(view, columns), shownRows(view, rows, order)),
    FormatMessage.string({ id: 'copySuccess' }),
  );
  return <div className={base}>
    <div className={`${base}-bar`}>
      <span className={`${base}-count`}>{tr('rowCount', { count: rows.length })}</span>
      <a
        className={`${base}-link`}
        title={gridTr('fitAllTip')}
        onMouseDown={keepFocus}
        onClick={() => actions.current && actions.current.fitAll()}
      >
        {gridTr('fitAll')}
      </a>
      {view.sorts.length > 0 && <a
        className={`${base}-link`}
        onMouseDown={keepFocus}
        onClick={() => setView({ ...view, sorts: [] })}
      >
        {gridTr('clearSort')}
      </a>}
      {isMoved(view) && <a
        className={`${base}-link`}
        onMouseDown={keepFocus}
        onClick={() => setView({ ...view, order: plainView(columns.length).order })}
      >
        {gridTr('reset')}
      </a>}
      <span className={`${base}-space`}/>
      <Button onClick={() => onExport('csv')}><Icon type='fa-file-text-o'/>{tr('exportCsv')}</Button>
      <Button onClick={() => onExport('xlsx')}><Icon type='fa-file-excel-o'/>{tr('exportXlsx')}</Button>
      <Button onClick={copyAll}><Icon type='fa-files-o'/>{tr('copyAll')}</Button>
    </div>
    <div className={`${base}-grid`}>
      <ResultGrid
        columns={columns}
        rows={rows}
        view={view}
        order={order}
        onView={setView}
        actions={actions}
        initialWidths={kept && kept.widths}
        onWidths={onWidths}
        initialSelection={kept && kept.selection}
        onSelection={onSelection}
        initialScroll={kept && kept.scroll}
        onScrollAt={onScrollAt}
        cut={cut}
        onExport={onExport}
        rowMenu={rowMenu}
        onRowMenu={onRowMenu}
      />
    </div>
  </div>;
};

export default React.memo(ResultView);
