// One result set: its row count, the buttons that export or copy all of it, and the grid. The
// buttons and the context menu of the grid do the same thing.
import React, { useCallback, useMemo, useState } from 'react';
import {
  Button, Download, FormatMessage, Icon, Message,
} from 'components';
import ResultGrid from '../../../components/resultgrid';
import { Copy } from '../../../lib/event_tool';
import { exportMatrix, resultText } from '../../../lib/sqlconsole/cells';
import { toCsv, toXlsx } from '../../../lib/grid_export';
import { getPrefix } from '../../../lib/prefixUtil';
import { plainView, rowOrder } from '../../../lib/sqlconsole/grid_view';
import useRowMenu from './useRowMenu';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.result.${id}`, data });

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * @param {{item: {no: number, columns: Object[], rows: Array[], cut: string|null}, plan: Object,
 *   unit: number, at: number, count: number|null, catalogRef: {current: Object}}} props
 *   item: one `rows` item of lib/sqlconsole/model.js; unit, at, count: the unit it came from and
 *   where it stands among that unit's result sets (count null: the unit was cut short);
 *   catalogRef: the tab's catalog target and shell, read when an item is clicked
 */
const ResultView = ({
  item, plan, unit, at, count, catalogRef,
}) => {
  const base = `${getPrefix()}-sqlconsole-result`;
  const {
    no, columns, rows, cut,
  } = item;
  const [view, setView] = useState(() => plainView(columns.length));
  const order = useMemo(() => rowOrder(view.sorts, columns, rows), [view.sorts, columns, rows]);
  const onExport = useCallback((kind) => {
    const name = tr('fileName', { no });
    const matrix = exportMatrix(columns, rows);
    if (kind === 'csv') {
      Download([toCsv(matrix)], 'text/csv;charset=utf-8', `${name}.csv`);
    } else {
      Download([toXlsx(matrix, name)], XLSX, `${name}.xlsx`);
    }
    Message.success({ title: tr('exported', { count: rows.length }) });
  }, [item]);
  const { rowMenu, onRowMenu } = useRowMenu({
    item, plan, unit, at, count, catalogRef,
  });
  const copyAll = () => Copy(resultText(columns, rows), FormatMessage.string({ id: 'copySuccess' }));
  return <div className={base}>
    <div className={`${base}-bar`}>
      <span className={`${base}-count`}>{tr('rowCount', { count: rows.length })}</span>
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
        cut={cut}
        onExport={onExport}
        rowMenu={rowMenu}
        onRowMenu={onRowMenu}
      />
    </div>
  </div>;
};

export default React.memo(ResultView);
