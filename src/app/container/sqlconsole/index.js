// One query tab: toolbar, ace editor, splitter, response panel. TabItem only hides a tab, so
// the editor, the last result and a run in progress stay when the user goes to another tab.
//
// State and its owner:
//   draft (text, connection, database, row limit)   useDraft, this tab; a file per draft
//   the run, its plan and its outcome               useSqlRun (lifecycle.js), this tab
//   editor height                                   this tab, ui_state `sqlConsole.layout`
//   table names in the editor (popup rows)          tableNames.js, per editor; reads the model
//                                                   and the dialect through namesRef
//   the tab picked in the panel, the grid           ResultPanel, ResultGrid
// The text lives in ace and is mirrored into the draft on every change.
import React, {
  useEffect, useMemo, useRef, useState,
} from 'react';
import {
  Button, CodeEditor, FormatMessage, Message,
} from 'components';
import Splitter from '../../../components/splitter';
import { getUiState, setUiState } from '../../../lib/middle';
import { getPrefix } from '../../../lib/prefixUtil';
import { registerUnsaved, useUnsaved } from '../../../lib/unsaved';
import { addDomResize, removeDomResize } from '../../../lib/listener';
import { dialectOfConn } from '../../../lib/ddl_statements';
import { toUnits } from '../../../lib/sqlconsole/units';
import { dangers } from '../../../lib/sqlconsole/danger';
import { modelNames } from '../../../lib/sqlconsole/names';
import { runButton, shownRun } from '../../../lib/sqlconsole/lifecycle';
import { failureMarks } from '../../../lib/sqlconsole/marks';
import { connections, connTarget, pickConn } from '../tools/testdata/generate/connInfo';
import Toolbar from './Toolbar';
import ResultPanel from './ResultPanel';
import useSqlRun from './useSqlRun';
import useDraft from './useDraft';
import { memoryDraftsHeld } from '../../../lib/sqlconsole/drafts';
import { databaseOf } from './target';
import { attachTableNames } from './tableNames';
import {
  bindRunKey, readSource, resizeEditor, revealRow, selectSpan, showMarks,
} from './editor';
import './style/index.less';

const LAYOUT_KEY = 'sqlConsole.layout';
const NO_MARKS = failureMarks(null, [], '');

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.${id}`, data });

// Query text of a project without a file lives in memory only, and outlives its tab and its
// project. So no tab can be the one to report it: when the window closes the tab may be gone.
// Leaving the project loses none of it.
registerUnsaved({
  probe: leaving => (leaving === 'window' && memoryDraftsHeld()
    ? { kind: 'draft', label: tr('toolbar') } : null),
});

// the plan of a run: what is to be run and where, with no user name and no password
const planOf = (source, conn, target, dialect, draft) => ({
  units: toUnits(source, dialect),
  dialect,
  conn: {
    key: conn.defKey,
    name: target.name,
    host: target.host || target.address,
    database: databaseOf(draft, conn) || target.database,
  },
  database: databaseOf(draft, conn),
  maxRows: draft.maxRows,
  scope: source.scope,
  text: source.editorText,
});

const NoConnection = ({ base, openConnSettings }) => <div className={`${base}-noconn`}>
  <div className={`${base}-noconn-title`}>{tr('noConn.title')}</div>
  <div className={`${base}-noconn-hint`}>{tr('noConn.hint')}</div>
  <Button type='primary' onClick={openConnSettings}>{tr('noConn.open')}</Button>
</div>;

/**
 * @param {{draftId: string, tabKey: string, activeKey: string, dataSource: Object,
 *   getDataSource: () => Object, getConfig: () => Object, projectFile: string,
 *   hasRender: (instance: Object) => void, hasDestory: () => void,
 *   openConnSettings: () => void}} props
 */
const SqlConsole = ({
  draftId, tabKey, activeKey, dataSource, getDataSource, getConfig, projectFile,
  hasRender, hasDestory, openConnSettings,
}) => {
  const base = `${getPrefix()}-sqlconsole`;
  const aceRef = useRef(null);
  const editorBox = useRef(null);
  const { draft, update, flush } = useDraft(projectFile, draftId);
  const run = useSqlRun({ getDataSource, getConfig });
  const [layout, setLayout] = useState(() => getUiState(LAYOUT_KEY, {}) || {});
  const conn = pickConn(dataSource, draft.connKey);
  const target = connTarget(dataSource, conn);
  const shown = shownRun(run.state);

  const requestRun = () => {
    const ace = aceRef.current;
    const latest = getDataSource();
    const chosen = pickConn(latest, draft.connKey);
    const chosenTarget = connTarget(latest, chosen);
    if (!ace || !chosen || !chosenTarget.complete) {
      return;
    }
    const dialect = dialectOfConn(latest, chosen);
    const plan = planOf(readSource(ace), chosen, chosenTarget, dialect, draft);
    if (plan.units.length === 0) {
      if (plan.scope === 'selection') {
        Message.warring({ title: tr('nothingSelected') });
      }
      return;
    }
    flush();
    run.request(plan, dangers(plan.units, dialect));
  };
  const runRef = useRef(requestRun);
  runRef.current = requestRun;

  // What the editor's table names read, at the moment they read it: the latest model (a closure
  // from onLoad would keep the first one) and the dialect of the draft's connection, which
  // changes when the user picks another connection. A second source joins here later:
  // joinNames(modelNames(latest), namesOfDatabase), cached per connection and database.
  const namesRef = useRef(null);
  namesRef.current = () => {
    const latest = getDataSource();
    return {
      names: modelNames(latest),
      dialect: dialectOfConn(latest, pickConn(latest, draft.connKey)),
      labels: { table: tr('names.table'), view: tr('names.view') },
    };
  };

  // Closing stops a query that is running. `flush` puts what was typed a moment ago where the
  // drafts are kept, before anybody asks what they hold.
  useUnsaved(() => (run.busy ? { kind: 'running', label: tr('toolbar') } : null), flush);
  const busyRef = useRef(false);
  busyRef.current = run.busy;
  useEffect(() => {
    hasRender({ busyMessage: () => (busyRef.current ? tr('closeBusy') : undefined) });
    return () => hasDestory();
  }, []);

  useEffect(() => {
    if (activeKey === tabKey && aceRef.current) {
      resizeEditor(aceRef.current);
    }
  }, [activeKey]);
  const hasConn = connections(dataSource).length > 0;
  useEffect(() => {
    if (!hasConn) {
      return undefined;
    }
    const id = `sqlconsole-${tabKey}`;
    const box = editorBox.current;
    addDomResize(box, id, () => aceRef.current && resizeEditor(aceRef.current));
    return () => {
      removeDomResize(box, id);
      aceRef.current = null;
    };
  }, [hasConn]);

  const marks = useMemo(() => (shown && shown.stop
    ? failureMarks(shown.plan, shown.units, draft.text) : NO_MARKS), [run.state, draft.text]);
  useEffect(() => {
    const ace = aceRef.current;
    if (!ace) {
      return;
    }
    showMarks(ace, marks);
    marks.ranges.length > 0 && revealRow(ace, marks.ranges[0].startRow);
  }, [marks]);

  const onLoad = (ace) => {
    aceRef.current = ace;
    bindRunKey(ace, () => runRef.current());
    attachTableNames(ace, () => namesRef.current());
  };
  const onSize = (px) => {
    const next = px === null ? {} : { ...layout, editor: px };
    setLayout(next);
    setUiState(LAYOUT_KEY, next);
  };
  const button = runButton(run.state);
  if (!hasConn) {
    return <div className={base}>
      <NoConnection base={base} openConnSettings={openConnSettings}/>
    </div>;
  }
  return <div className={base}>
    <Toolbar
      button={button}
      waiting={run.state.phase === 'confirming'}
      conn={conn}
      incomplete={!!target && !target.complete}
      dataSource={dataSource}
      getConfig={getConfig}
      draft={draft}
      onDraft={update}
      onRun={requestRun}
      onStop={run.stop}
    />
    <div
      ref={editorBox}
      className={`${base}-editor`}
      style={layout.editor ? { flex: 'none', height: layout.editor } : undefined}
    >
      <CodeEditor
        mode='sql'
        value={draft.text}
        onChange={e => update({ text: e.target.value })}
        onLoad={onLoad}
        width='100%'
        height='100%'
        style={{ height: '100%' }}
      />
    </div>
    <Splitter axis='y' side='before' min={80} keep={120} onSize={onSize}/>
    <div className={`${base}-response`}>
      <ResultPanel
        state={run.state}
        canSelect={!!shown && shown.plan.text === draft.text}
        onSelect={span => aceRef.current && selectSpan(aceRef.current, span)}
      />
    </div>
  </div>;
};

export default SqlConsole;
