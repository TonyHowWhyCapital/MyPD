// One result set: its row count, the buttons that export or copy all of it, and the grid. The
// buttons and the context menu of the grid do the same thing.
import React, { useCallback } from 'react';
import {
  Button, Download, FormatMessage, Icon, Message,
} from 'components';
import ResultGrid from '../../../components/resultgrid';
import { Copy } from '../../../lib/event_tool';
import { exportMatrix, resultText } from '../../../lib/sqlconsole/cells';
import { toCsv, toXlsx } from '../../../lib/grid_export';
import { getPrefix } from '../../../lib/prefixUtil';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.result.${id}`, data });

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * @param {{item: {no: number, columns: Object[], rows: Array[], cut: string|null}}} props
 *   one `rows` item of lib/sqlconsole/model.js
 */
const ResultView = ({ item }) => {
  const base = `${getPrefix()}-sqlconsole-result`;
  const {
    no, columns, rows, cut,
  } = item;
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
      <ResultGrid columns={columns} rows={rows} cut={cut} onExport={onExport}/>
    </div>
  </div>;
};

export default React.memo(ResultView);
