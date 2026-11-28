// The execution summary: one row for each thing a unit did, from summaryRows(), drawn the same
// while the run goes on and after it. A run the database never saw (no Java, no driver, no login)
// is the message of the tool instead of a table.
import React from 'react';
import { FormatMessage, Icon } from 'components';
import { getPrefix } from '../../../lib/prefixUtil';
import { summaryRows, TOOL_FAILED } from '../../../lib/sqlconsole/model';
import { refLabel } from '../../../lib/sqlconsole/catalog/model';
import { checkErrorParts } from '../tools/testdata/rules/queryText';
import { say } from '../tools/testdata/rules/i18n';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.${id}`, data });

const ICONS = {
  done: 'fa-check',
  info: 'fa-info',
  failed: 'fa-times',
  cancelled: 'fa-ban',
  running: 'fa-spinner',
  waiting: 'fa-ellipsis-h',
  notRun: 'fa-minus',
};

export const timeText = (ms) => {
  if (ms < 1000) {
    return `${ms} ms`;
  }
  if (ms < 60000) {
    return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
  }
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${`${seconds % 60}`.padStart(2, '0')}`;
};

const number = n => (n === null ? '' : n.toLocaleString());

const Text = ({ row, base, hasRows, onResult }) => {
  if (row.kind === 'rows') {
    return <React.Fragment>
      <a onClick={(e) => { e.stopPropagation(); onResult(row.resultNo); }}>
        {tr('text.result', { no: row.resultNo })}
      </a>
      {row.cut && <span className={`${base}-note`}>
        {tr(row.cut === 'rows' ? 'text.cutRows' : 'text.cutBudget', { count: row.rowsReturned })}
      </span>}
    </React.Fragment>;
  }
  if (row.kind === 'error') {
    return <React.Fragment>
      <span className={`${base}-message`}>
        {row.code === TOOL_FAILED ? tr('text.toolFailed') : row.text}
      </span>
      {row.line > 0 && <span className={`${base}-note`}>{tr('text.line', { line: row.line })}</span>}
    </React.Fragment>;
  }
  if (row.kind === 'message') {
    return <span className={`${base}-message`}>{row.text}</span>;
  }
  if (row.kind === 'elided') {
    return <span className={`${base}-note`}>{tr('text.elided', row.elided)}</span>;
  }
  if (row.kind === 'count') {
    return hasRows ? null : <span className={`${base}-note`}>{tr('text.noResult')}</span>;
  }
  if (row.status === 'done') {
    return <span className={`${base}-note`}>{tr('text.noResult')}</span>;
  }
  return row.status === 'cancelled' ? <span className={`${base}-note`}>{tr('text.stopped')}</span> : null;
};

// What a run that did not reach the database says, as QueryResult.js says it for a query check
const Refused = ({ base, error }) => {
  const parts = checkErrorParts(say, error);
  return <div className={`${base}-refused`}>
    <div className={`${base}-refused-head`}>
      <Icon type='fa-times-circle'/><b>{tr('panel.refusedTitle')}</b>
    </div>
    <div className={`${base}-refused-text`}>{parts.text}</div>
    {parts.raw && <pre className={`${base}-refused-raw`}>{parts.raw}</pre>}
  </div>;
};

const headOf = (run, count) => {
  let id = 'summaryHead';
  if (!run.stop) {
    id = 'summaryHeadRunning';
  } else if (run.stop.reason === 'cancelled') {
    id = 'summaryHeadStopped';
  }
  const conn = [run.plan.conn.name, run.plan.database || run.plan.conn.database]
    .filter(v => v).join(' / ');
  return tr(`panel.${id}`, { conn, count, time: timeText(run.ms || 0) });
};

/**
 * @param {{run: {plan, units, stop, ms}, canSelect: boolean,
 *   onSelect: (span: Object) => void, onResult: (no: number) => void}} props
 */
const Summary = ({
  run, canSelect, onSelect, onResult,
}) => {
  const base = `${getPrefix()}-sqlconsole-summary`;
  const { plan, units, stop } = run;
  if (stop && stop.reason === 'refused') {
    return <Refused base={base} error={stop.error}/>;
  }
  const rows = summaryRows(plan, units, stop);
  const withRows = rows.filter(r => r.kind === 'rows').map(r => r.unit);
  return <div className={base}>
    <div className={`${base}-head`}>
      <span>{headOf(run, plan.units.length)}</span>
      {plan.scope === 'selection' && <em>{tr('panel.scopeSelection')}</em>}
      {plan.scope === 'object' && plan.subject
        && <em>{tr('panel.scopeObject', { name: refLabel(plan.subject) })}</em>}
    </div>
    <div className={`${base}-scroll`}>
      <table>
        <thead>
          <tr>
            <th className={`${base}-no`}>{tr('column.no')}</th>
            <th className={`${base}-status`}>{tr('column.status')}</th>
            <th>{tr('column.message')}</th>
            <th className={`${base}-num`}>{tr('column.returned')}</th>
            <th className={`${base}-num`}>{tr('column.affected')}</th>
            <th className={`${base}-num`}>{tr('column.time')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => <tr
            key={row.key}
            className={`${base}-row ${base}-row-${row.status}${canSelect ? ` ${base}-row-link` : ''}`}
            title={canSelect ? tr('text.clickToSelect') : undefined}
            onClick={() => canSelect && onSelect(row.span)}
          >
            <td className={`${base}-no`}>{row.first ? `#${row.unit + 1}` : ''}</td>
            <td className={`${base}-status`}>
              <span className={`${base}-badge ${base}-badge-${row.status}`}>
                <Icon type={ICONS[row.status]}/>{tr(`status.${row.status}`)}
              </span>
            </td>
            <td className={`${base}-text`}>
              <Text
                row={row}
                base={base}
                hasRows={withRows.includes(row.unit)}
                onResult={onResult}
              />
            </td>
            <td className={`${base}-num`}>{number(row.rowsReturned)}</td>
            <td className={`${base}-num`}>{number(row.rowsAffected)}</td>
            <td className={`${base}-num`}>{row.first && row.ms !== null ? timeText(row.ms) : ''}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
};

export default React.memo(Summary);
