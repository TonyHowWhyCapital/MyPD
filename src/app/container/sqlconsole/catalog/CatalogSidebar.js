// The database tree of one query tab: header, search, tree. React.memo with primitive props, one
// stable target and one stable ref, so the tab's re-render on every keystroke stops here.
//
// What it owns (component state, this tab and this target): the open nodes and the search text,
// also kept in lib/sqlconsole/catalog/memo.js per draft and target, so a project refresh, which
// remounts every tab, finds the tree as it was; and the selection (lib/sqlconsole/catalog/
// selection.js), one row or several that a drag carries together. What it reads: the store's
// view (useCatalogView) and, at click time, hostRef.current.
//
// The sidebar asks the store for what its rows wait for (asksOf), in one effect, when it is
// shown: the first showing, a refresh, a remount and a switch of target all come out of that one
// rule, and a folded sidebar or a tab that is not in front starts no call. A catalog a run marked
// stale is refreshed by the same effect, which is why nothing here shows a banner: the tree
// changes behind what is shown and the header says so.
//
// Redraws: when the view moves (a load changed something), when the open nodes, the search or the
// selection change, and when `shown`, `width` or `folded` change. Not when the editor's text does.

import React, {
  useEffect, useMemo, useRef, useState,
} from 'react';
import {
  ContextMenu, FormatMessage, Icon, Message,
} from 'components';
import { getPrefix } from '../../../../lib/prefixUtil';
import { Copy } from '../../../../lib/event_tool';
import { writeCatalogDrag, writeCatalogRowTables } from '../../../../lib/table_drag';
import { ask, view as storeView } from '../../../../lib/sqlconsole/catalog/store';
import { actionById, menuFor, primaryAction } from '../../../../lib/sqlconsole/catalog/actions';
import { KIND, NODE_ICONS } from '../../../../lib/sqlconsole/catalog/kinds';
import { recall, remember } from '../../../../lib/sqlconsole/catalog/memo';
import { statementText } from '../../../../lib/sqlconsole/catalog/statements';
import { detailsOf } from '../../../../lib/sqlconsole/catalog/wait';
import {
  NONE, pick, pickedRows, pointAt,
} from '../../../../lib/sqlconsole/catalog/selection';
import {
  asksOf, initialExpanded, nodeId, visibleRows,
} from '../../../../lib/sqlconsole/catalog/rows';
import { failureText, useCatalogView } from './useCatalog';
import CatalogTree from './CatalogTree';
import { openSourceDialog } from './SourceDialog';
import './style/index.less';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.catalog.${id}`, data });

// before the outline is read the database row is open, so its note shows
const DATABASE_OPEN = new Set(['db']);

const titleOf = ({ title }) => (title.database ? `${title.conn} / ${title.database}` : title.conn);

// opening a table opens its columns too: that is what a person opened it to see
const withColumns = (open, row) => {
  if (row.node.type === 'object' && KIND[row.node.object.ref.kind].opens.includes('columns')) {
    open.add(nodeId({ type: 'folder', owner: row.node.object.ref, folder: 'columns' }));
  }
  return open;
};

// What each effect of the actions does, and the only place that does it. `hostRef.current` is
// what the tab lends (the run, the editor, the shell of the calls); it is read when it is needed,
// so a statement that waited for its details goes to the tab as it is then.
const PERFORM = {
  run: ({ sql, subject }, { hostRef }) => {
    hostRef.current.runObject(sql, subject) === 'busy' && Message.warring({ title: tr('busy') });
  },
  insertName: ({ parts, style }, { hostRef }) => hostRef.current.insertNames(
    [{ source: 'database', parts, style }]),
  copy: ({ text }) => Copy(text, tr('copied')),
  source: ({ ref }, { key, hostRef }) => openSourceDialog(key, ref, hostRef.current.shell),
  ask: ({ request }, { key, hostRef }) => ask(key, request, hostRef.current.shell),
  insertStatement: async ({ form, ref }, { key, hostRef }) => {
    const details = await detailsOf(key, ref, {
      shell: hostRef.current.shell, columnsOnly: ['select', 'insert'].includes(form),
    });
    const now = storeView(key);
    if (details.status !== 'ready' || !now || now.outline.status !== 'ready') {
      Message.error({
        title: tr('note.failed', { message: details.failure ? failureText(details.failure) : '' }),
      });
      return;
    }
    hostRef.current.insertStatement(statementText(form, ref, details.value, now.outline.value));
  },
};

/**
 * Carries out one Effect of lib/sqlconsole/catalog/actions.js.
 * @param {import('../../../../lib/sqlconsole/catalog/actions').Effect} effect
 * @param {{key: string, hostRef: {current: Object}}} where
 * @returns {void | Promise<void>}
 */
export const perform = (effect, where) => PERFORM[effect.type](effect, where);

// a menu item that cannot act now is greyed; ContextMenu has no disabled items, only a style
const GREYED = { opacity: 0.45 };

const CatalogPane = ({
  target, draftId, shown, idle, onFold, hostRef,
}) => {
  const base = `${getPrefix()}-sqlconsole-catalog`;
  const { key } = target;
  const view = useCatalogView(key);
  const [state, setState] = useState(() => recall(draftId, key));
  const [selection, setSelection] = useState(NONE);
  const search = useRef(null);
  const outline = view && view.outline;
  const expanded = useMemo(() => state.expanded || (outline && outline.status === 'ready'
    ? initialExpanded(outline.value) : DATABASE_OPEN), [state.expanded, outline]);
  const rows = useMemo(
    () => (view ? visibleRows({ view, expanded, query: state.query }) : []),
    [view, expanded, state.query]);

  useEffect(() => {
    remember(draftId, key, state);
  }, [state]);

  // what the rows wait for, and the refresh a run called for
  useEffect(() => {
    if (!view || !shown) {
      return;
    }
    const { shell } = hostRef.current;
    asksOf(rows).forEach(request => ask(key, request, shell));
    if (view.stale && view.outline.status === 'ready' && !view.refreshing) {
      ask(key, { type: 'refresh' }, shell);
    }
  }, [rows, view && view.stale, shown]);

  const [menu, setMenu] = useState(null);
  // what the actions are asked with: nothing is offered on rows of a catalog that is not read
  const ctx = outline && outline.status === 'ready' ? { idle, outline: outline.value } : null;
  const latest = useRef(null);
  latest.current = {
    rows, expanded, ctx, selection,
  };
  const on = useMemo(() => {
    const update = patch => setState(now => ({ ...now, ...patch }));
    const toggle = (id) => {
      const next = new Set(latest.current.expanded);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        const row = latest.current.rows.find(r => r.id === id);
        row && withColumns(next, row);
      }
      update({ expanded: next });
    };
    const act = (action, row) => {
      const { ctx: now } = latest.current;
      const why = action.blocked(now);
      if (why) {
        Message.warring({ title: tr(why) });
        return;
      }
      perform(action.effect(row.node, now), { key, hostRef });
    };
    // the parts and the style a row is dragged by: the rows of objects and columns have them
    const named = row => (latest.current.ctx && ['object', 'column'].includes(row.node.type)
      ? actionById('insertName').effect(row.node, latest.current.ctx) : null);
    return {
      select: (id, how) => setSelection(now => pick(now, latest.current.rows, id, how)),
      toggle,
      primary: (row) => {
        const action = latest.current.ctx && primaryAction(row);
        if (action) {
          act(action, row);
        } else if (row.expandable) {
          toggle(row.id);
        }
      },
      menu: (e, row) => {
        const { ctx: now } = latest.current;
        e.preventDefault();
        setSelection(before => pointAt(before, row.id));
        now && menuFor(row, now).length > 0
          && setMenu({ position: { left: e.clientX, top: e.clientY }, row });
      },
      menuClick: (e, item, row) => act(actionById(item.key), row),
      copy: (row) => {
        const { ctx: now } = latest.current;
        now && menuFor(row, now).some(item => item.key === 'copyName')
          && act(actionById('copyName'), row);
      },
      draggable: row => !!named(row),
      dragStart: (e, row) => {
        const { rows: visible, selection: now } = latest.current;
        const dragged = pickedRows(now, visible, row).filter(named);
        writeCatalogDrag(e.dataTransfer, dragged.map((r) => {
          const { parts, style } = named(r);
          return { parts, style };
        }));
        writeCatalogRowTables(e.dataTransfer, dragged.map(r => r.node), target);
      },
      cancel: lane => ask(key, { type: 'cancel', lane }, hostRef.current.shell),
      ask: request => ask(key, request, hostRef.current.shell),
      scrolled: scroll => update({ scroll }),
      search: () => search.current && search.current.focus(),
    };
  }, [key]);

  const refreshing = !!view && (view.refreshing || view.outline.status === 'loading');
  return <React.Fragment>
    <div className={`${base}-head`}>
      <Icon type='fa-database'/>
      <span className={`${base}-title`} title={titleOf(target)}>{titleOf(target)}</span>
      {refreshing && <span className={`${base}-refreshing`} title={tr('refreshing')}>
        <Icon type={NODE_ICONS.loading}/></span>}
      <Icon
        type='fa-refresh'
        className={`${base}-action`}
        title={tr('refresh')}
        onClick={() => on.ask({ type: 'refresh' })}
      />
      <Icon
        type='fa-angle-double-left'
        className={`${base}-action`}
        title={tr('fold')}
        onClick={() => onFold(true)}
      />
    </div>
    <div className={`${base}-search`}>
      <input
        ref={search}
        type='text'
        value={state.query}
        placeholder={tr('search')}
        onChange={(e) => {
          // read now: the event is gone by the time the update runs
          const query = e.target.value;
          setState(now => ({ ...now, query }));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setState(now => ({ ...now, query: '' }));
          }
        }}
      />
    </div>
    <CatalogTree
      rows={rows}
      selected={selection.cursor}
      picked={selection.ids}
      scroll={state.scroll}
      on={on}
    />
    {menu && ctx && <ContextMenu
      position={menu.position}
      menus={menuFor(menu.row, ctx).map(item => ({
        key: item.key,
        icon: item.icon,
        name: tr(`action.${item.key}`),
        style: item.blocked ? GREYED : undefined,
      }))}
      menuClick={(e, item) => on.menuClick(e, item, menu.row)}
    />}
  </React.Fragment>;
};

/**
 * @param {Object} props
 * @param {import('../../../../lib/sqlconsole/catalog/target').CatalogTarget|null} props.target
 *   the tab's target; null when it has none. Stable while its key is.
 * @param {'noTarget'|'notOffered'|null} props.absent   why there is no target: the text id of
 *   what the sidebar says in its place
 * @param {string} props.draftId
 * @param {boolean} props.shown       the tab is the one in front: nothing is asked of a tab that
 *   is not
 * @param {boolean} props.idle        the tab's run is idle: the actions that run need it
 * @param {number} props.width
 * @param {boolean} props.folded      drawn as a rail, by choice or for lack of room
 * @param {(folded: boolean) => void} props.onFold   stable
 * @param {{current: {shell: Object}}} props.hostRef  stable; .current is new on each tab render
 */
const CatalogSidebar = ({
  target, absent, draftId, shown, idle, width, folded, onFold, hostRef,
}) => {
  const base = `${getPrefix()}-sqlconsole-catalog`;
  if (folded) {
    return <div className={`${base} ${base}-rail`}>
      <Icon
        type='fa-angle-double-right'
        className={`${base}-action`}
        title={tr('unfold')}
        onClick={() => onFold(false)}
      />
    </div>;
  }
  return <div className={base} style={{ width, flex: 'none' }}>
    {target
      ? <CatalogPane
        key={target.key}
        target={target}
        draftId={draftId}
        shown={shown}
        idle={idle}
        onFold={onFold}
        hostRef={hostRef}
      />
      : <React.Fragment>
        <div className={`${base}-head`}>
          <Icon type='fa-database'/>
          <span className={`${base}-title`}/>
          <Icon type='fa-angle-double-left' className={`${base}-action`} title={tr('fold')} onClick={() => onFold(true)}/>
        </div>
        <div className={`${base}-empty`}>{tr(absent)}</div>
      </React.Fragment>}
  </div>;
};

export default React.memo(CatalogSidebar);
