// One query tab: the database tree on the left; on the right the toolbar, the ace editor, a
// splitter and the response panel. TabItem only hides a tab, so the editor, the last result and
// a run in progress stay when the user goes to another tab.
//
// State and its owner:
//   draft (text, connection, database, row limit)   useDraft, this tab; a file per draft
//   the run, its plan and its outcome               useSqlRun (lifecycle.js), this tab
//   editor height                                   this tab, ui_state `sqlConsole.layout`
//   sidebar width and fold                          ui_state `sqlConsole.sidebar`,
//                                                   catalog/layout.js
//   the catalog of the tab's target (outline,       lib/sqlconsole/catalog/store.js, one for every
//   details, definitions)                           tab on that target
//   the open nodes, the search of the tree          CatalogSidebar, this tab and target
//   table names in the editor (popup rows)          tableNames.js, per editor; reads the model,
//                                                   the catalog and the dialect through namesRef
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
import { joinNames, modelNames } from '../../../lib/sqlconsole/names';
import { runButton, shownRun } from '../../../lib/sqlconsole/lifecycle';
import { failureMarks } from '../../../lib/sqlconsole/marks';
import { connections, connTarget, pickConn } from '../tools/testdata/generate/connInfo';
import Toolbar from './Toolbar';
import ResultPanel from './ResultPanel';
import useSqlRun from './useSqlRun';
import { useRunKey } from './runKey';
import useDraft from './useDraft';
import { memoryDraftsHeld } from '../../../lib/sqlconsole/drafts';
import { databaseOf } from './target';
import { attachTableNames } from './tableNames';
import CatalogBoundary from './catalog/CatalogBoundary';
import CatalogSidebar from './catalog/CatalogSidebar';
import { useSidebarLayout } from './catalog/layout';
import {
  catalogNamesOf, useCatalogHold, useCatalogTarget, useStaleAfterRun,
} from './catalog/useCatalog';
import {
  insertNames, insertStatement, readSource, resizeEditor, revealRow, selectSpan,
  showMarks,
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

// the plan of a run: what is to be run and where, with no user name and no password. `subject` is
// the object of the tree that a run from the tree is of, `{kind, schema, name, ...}`, else null
const planOf = (source, conn, target, dialect, draft, subject) => ({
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
  subject,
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
  const rootRef = useRef(null);
  const { draft, update, flush } = useDraft(projectFile, draftId, activeKey === tabKey);
  const run = useSqlRun({ getDataSource, getConfig });
  const [layout, setLayout] = useState(() => getUiState(LAYOUT_KEY, {}) || {});
  const conn = pickConn(dataSource, draft.connKey);
  const target = connTarget(dataSource, conn);
  const shown = shownRun(run.state);

  /**
   * Starts a run of `source`, which is not always the editor's text. The answer says what became
   * of it, so what asked can tell a refused run from a started one:
   *   'busy'      a run is going on or waits for the question (phase is not idle; the button
   *               reads 'run' while confirming, so it is not the phase to judge by)
   *   'noTarget'  no connection, or one that is not complete
   *   'empty'     nothing to run (a warning only for an empty selection)
   *   'started'
   * @param {{text: string, base: number, baseLine: number, scope: string,
   *   editorText: string|null}} source
   * @param {Object|null} subject
   * @returns {'started'|'busy'|'noTarget'|'empty'}
   */
  const requestPlan = (source, subject = null) => {
    if (run.state.phase !== 'idle') {
      return 'busy';
    }
    const latest = getDataSource();
    const chosen = pickConn(latest, draft.connKey);
    const chosenTarget = connTarget(latest, chosen);
    if (!chosen || !chosenTarget.complete) {
      return 'noTarget';
    }
    const dialect = dialectOfConn(latest, chosen);
    const plan = planOf(source, chosen, chosenTarget, dialect, draft, subject);
    if (plan.units.length === 0) {
      plan.scope === 'selection' && Message.warring({ title: tr('nothingSelected') });
      return 'empty';
    }
    flush();
    run.request(plan, dangers(plan.units, dialect));
    return 'started';
  };
  const requestRun = () => aceRef.current && requestPlan(readSource(aceRef.current));

  // What the editor's table names read, at the moment they read it: the latest model (a closure
  // from onLoad would keep the first one), the names of the database the tab points at, and the
  // dialect of the draft's connection, which changes when the user picks another connection.
  const { target: catalogTarget, absent } = useCatalogTarget(dataSource, draft, projectFile);
  useCatalogHold(catalogTarget, projectFile);
  useStaleAfterRun(run.state, getDataSource, projectFile);
  const dialectNow = () => {
    const latest = getDataSource();
    return dialectOfConn(latest, pickConn(latest, draft.connKey));
  };
  const namesRef = useRef(null);
  namesRef.current = () => {
    const latest = getDataSource();
    return {
      names: joinNames(catalogNamesOf(catalogTarget && catalogTarget.key), modelNames(latest)),
      dialect: dialectNow(),
      labels: { table: tr('names.table'), view: tr('names.view'), database: tr('names.database') },
    };
  };

  // What the sidebar may do to the tab, read at click time through a ref that is new on every
  // render, so the sidebar's props stay as they are and typing does not redraw it.
  const hostRef = useRef(null);
  hostRef.current = {
    runObject: (sql, subject) => requestPlan({
      text: sql, base: 0, baseLine: 1, scope: 'object', editorText: null,
    }, subject),
    insertNames: refs => aceRef.current && insertNames(aceRef.current, refs, dialectNow()),
    insertStatement: text => aceRef.current && insertStatement(aceRef.current, text),
    shell: { getDataSource, getConfig, projectFile },
  };

  // What the rows of a result need of the tab when one of the "copy as SQL" items is clicked, as
  // of that moment: the tab's target now, and the shell the catalog reads through.
  const catalogRef = useRef(null);
  catalogRef.current = {
    target: catalogTarget,
    shell: { getDataSource, getConfig, projectFile },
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
  const sidebar = useSidebarLayout(tabKey, hasConn);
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
    attachTableNames(ace, () => namesRef.current());
  };
  const onSize = (px) => {
    const next = px === null ? {} : { ...layout, editor: px };
    setLayout(next);
    setUiState(LAYOUT_KEY, next);
  };
  useRunKey(rootRef, hasConn, requestRun);
  const button = runButton(run.state);
  if (!hasConn) {
    return <div className={base}>
      <NoConnection base={base} openConnSettings={openConnSettings}/>
    </div>;
  }
  return <div className={base} ref={rootRef}>
    <div className={`${base}-body`} ref={sidebar.bodyRef}>
      <CatalogBoundary width={sidebar.width}>
        <CatalogSidebar
          target={catalogTarget}
          absent={absent}
          draftId={draftId}
          shown={activeKey === tabKey}
          idle={run.state.phase === 'idle'}
          width={sidebar.width}
          folded={sidebar.folded}
          onFold={sidebar.setFolded}
          hostRef={hostRef}
        />
      </CatalogBoundary>
      {!sidebar.folded && <Splitter
        axis='x'
        side='before'
        min={sidebar.min}
        keep={sidebar.keep}
        onSize={sidebar.onSize}
      />}
      <div className={`${base}-main`}>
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
            catalogRef={catalogRef}
          />
        </div>
      </div>
    </div>
  </div>;
};

export default SqlConsole;
