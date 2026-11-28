// Run / Stop, then the connection, the database and the most rows a result keeps.
//
// The database list is read the first time its select is touched and kept for the connection.
// A connection whose list cannot be read has no database select, unless a database was chosen
// for it before: what a run will use is always on show.
import React, { useRef, useState } from 'react';
import {
  Button, FormatMessage, Icon, Select,
} from 'components';
import { listDatabases } from '../../../lib/middle';
import { canChooseDatabase, databaseOfUrl } from '../../../lib/db_database';
import { MAX_ROWS_CHOICES } from '../../../lib/sqlconsole/model';
import { connections } from '../tools/testdata/generate/connInfo';
import { getPrefix } from '../../../lib/prefixUtil';
import { databaseOf, urlOf } from './target';
import { RUN_KEYS } from './runKey';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.toolbarItem.${id}`, data });

const { Option } = Select;

const Field = ({
  base, kind, label, children,
}) => <span className={`${base}-field ${base}-field-${kind}`}>
  <i>{label}</i>
  {children}
</span>;

// {names, status: 'loading' | 'ok' | 'failed'} of each connection, by its key
const useDatabases = (dataSource, getConfig) => {
  const [lists, setLists] = useState({});
  const asked = useRef({});
  const load = (conn) => {
    const key = conn.defKey;
    if (asked.current[key] || !canChooseDatabase(urlOf(conn))) {
      return;
    }
    asked.current[key] = true;
    setLists(pre => ({ ...pre, [key]: { names: [], status: 'loading' } }));
    listDatabases(dataSource, getConfig(), conn.properties || {}).then((names) => {
      setLists(pre => ({
        ...pre,
        [key]: { names: [].concat(names).sort((a, b) => a.localeCompare(b)), status: 'ok' },
      }));
    }).catch(() => {
      setLists(pre => ({ ...pre, [key]: { names: [], status: 'failed' } }));
    });
  };
  return [lists, load];
};

/**
 * @param {{button: 'run'|'stop'|'stopping', waiting: boolean, conn: Object|null,
 *   incomplete: boolean, dataSource: Object, getConfig: () => Object, draft: Object,
 *   onDraft: (patch: Object) => void, onRun: () => void, onStop: () => void}} props
 */
const Toolbar = ({
  button, waiting, conn, incomplete, dataSource, getConfig, draft, onDraft, onRun, onStop,
}) => {
  const base = `${getPrefix()}-sqlconsole-toolbar`;
  const [lists, load] = useDatabases(dataSource, getConfig);
  const busy = button !== 'run';
  const url = urlOf(conn);
  const list = (conn && lists[conn.defKey]) || { names: [], status: '' };
  const chosen = databaseOf(draft, conn);
  const own = databaseOfUrl(url);
  const current = chosen || own;
  const names = [own, current].reduce((all, n) => (n && !all.includes(n) ? all.concat(n) : all),
    list.names);
  const showDatabase = !!conn && canChooseDatabase(url) && (list.status !== 'failed' || !!chosen);
  const runDisabled = waiting || incomplete || !conn;
  let tip = tr('runTip', { key: RUN_KEYS[0], alt: RUN_KEYS[1] });
  if (waiting) {
    tip = tr('confirming');
  } else if (incomplete) {
    tip = tr('incomplete');
  }
  return <div className={base}>
    {button === 'run'
      ? <span title={tip}>
        <Button type='primary' disable={runDisabled} onClick={onRun}>
          <Icon type='fa-play'/>{tr('run')}<kbd className={`${base}-key`}>{RUN_KEYS[0]}</kbd>
        </Button>
      </span>
      : <span title={tr('stopTip')}>
        <Button disable={button === 'stopping'} onClick={onStop}>
          <Icon type={button === 'stopping' ? 'fa-spinner' : 'fa-stop'}/>
          {tr(button === 'stopping' ? 'stopping' : 'stop')}
        </Button>
      </span>}
    <span className={`${base}-space`}/>
    <Field base={base} kind='conn' label={tr('connection')}>
      <span className={`${base}-select ${base}-select-conn`}>
        <Select
          value={conn ? conn.defKey : ''}
          notAllowEmpty
          allowClear={false}
          disable={busy}
          onChange={e => onDraft({ connKey: e.target.value, database: '' })}
        >
          {connections(dataSource).map(c => (
            <Option key={c.defKey} value={c.defKey}>{c.defName || c.defKey}</Option>))}
        </Select>
      </span>
    </Field>
    {showDatabase && <Field base={base} kind='db' label={tr('database')}>
      <span
        className={`${base}-select ${base}-select-db`}
        title={list.status === 'loading' ? tr('loadingDatabases') : current}
        onMouseDownCapture={() => load(conn)}
      >
        <Select
          value={current}
          notAllowEmpty
          allowClear={false}
          disable={busy}
          onChange={e => onDraft({
            connKey: conn.defKey,
            database: e.target.value === own ? '' : e.target.value,
          })}
        >
          {names.map(n => <Option key={n} value={n}>{n}</Option>)}
        </Select>
      </span>
    </Field>}
    <Field base={base} kind='rows' label={tr('maxRows')}>
      <span className={`${base}-select ${base}-select-rows`}>
        <Select
          value={`${draft.maxRows}`}
          notAllowEmpty
          allowClear={false}
          disable={busy}
          onChange={e => onDraft({ maxRows: Number(e.target.value) })}
        >
          {MAX_ROWS_CHOICES.map(n => (
            <Option key={n} value={`${n}`}>{tr('rows', { count: n })}</Option>))}
        </Select>
      </span>
    </Field>
  </div>;
};

export default React.memo(Toolbar);
