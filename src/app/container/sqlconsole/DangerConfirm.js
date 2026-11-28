// The question before a run that holds DROP, TRUNCATE, or a DELETE or UPDATE with no WHERE:
// where it would run and which statements those are.
//
// Opened with openModal and an onClose, not Modal.confirm: Modal.confirm tells nothing when it
// is closed with Esc or the cross, and the tab must always leave the state `confirming`.
import React from 'react';
import { Button, FormatMessage, Icon, openModal } from 'components';
import { getPrefix } from '../../../lib/prefixUtil';

const LISTED = 20;

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.danger.${id}`, data });

const place = (plan) => {
  const { conn } = plan;
  return [
    ['connection', conn.name],
    ['host', conn.host],
    ['database', plan.database || conn.database],
  ].filter(([, value]) => value);
};

/**
 * The body of the dialog. plan.conn holds a name, a server and a database: there is no user
 * name and no password in a plan to show.
 * @param {{plan: Object, dangers: Object[]}} props
 */
export const DangerBody = ({ plan, dangers }) => {
  const base = `${getPrefix()}-sqlconsole-danger`;
  const listed = dangers.slice(0, LISTED);
  return <div className={base}>
    <div className={`${base}-lead`}><Icon type='fa-exclamation-triangle'/>{tr('lead')}</div>
    <dl className={`${base}-target`}>
      {place(plan).map(([key, value]) => <React.Fragment key={key}>
        <dt>{tr(key)}</dt>
        <dd>{value}</dd>
      </React.Fragment>)}
    </dl>
    <div className={`${base}-title`}>{tr('statements')}</div>
    <ol className={`${base}-list`}>
      {listed.map(d => <li key={`${d.span.start}:${d.reason}`}>
        <div className={`${base}-reason`}>
          <b>{tr(`reason.${d.reason}`)}</b>
          <span>{tr('line', { line: d.line })}</span>
        </div>
        <code>{d.preview}</code>
      </li>)}
    </ol>
    {dangers.length > listed.length
      && <div className={`${base}-more`}>{tr('more', { count: dangers.length - listed.length })}</div>}
  </div>;
};

/**
 * @param {Object} plan
 * @param {Object[]} dangers
 * @param {(ok: boolean) => void} answer  called exactly once: true for the Run button, false for
 *   Cancel, Esc, the cross or close()
 * @returns {{close: () => void}}
 */
export const askDanger = (plan, dangers, answer) => {
  let asked = false;
  let modal = null;
  const reply = (ok) => {
    if (!asked) {
      asked = true;
      answer(ok);
    }
  };
  const decide = ok => () => {
    reply(ok);
    modal && modal.close();
  };
  modal = openModal(<DangerBody plan={plan} dangers={dangers}/>, {
    small: true,
    plain: true,
    status: 'warring',
    title: tr('title'),
    onClose: () => reply(false),
    // Enter must not run a DROP: it takes the default button, which is Cancel
    onEnter: decide(false),
    buttons: [
      <Button key='cancel' type='primary' onClick={decide(false)}>{tr('cancel')}</Button>,
      <Button key='run' onClick={decide(true)}>{tr('run')}</Button>,
    ],
  });
  return { close: () => { reply(false); modal.close(); } };
};
