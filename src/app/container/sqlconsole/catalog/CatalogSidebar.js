// The database tree of one query tab: header, search, tree. React.memo with primitive props, one
// stable target and one stable ref, so the tab's re-render on every keystroke stops here.
//
// What it owns (component state, this tab and this target): the open nodes, the search text, the
// selected row. They are also kept in lib/sqlconsole/catalog/memo.js per draft and target, so a
// project refresh, which remounts every tab, finds the tree as it was. What it reads: the store's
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
import { FormatMessage, Icon } from 'components';
import { getPrefix } from '../../../../lib/prefixUtil';
import { ask } from '../../../../lib/sqlconsole/catalog/store';
import { KIND, NODE_ICONS } from '../../../../lib/sqlconsole/catalog/kinds';
import { recall, remember } from '../../../../lib/sqlconsole/catalog/memo';
import {
  asksOf, initialExpanded, nodeId, visibleRows,
} from '../../../../lib/sqlconsole/catalog/rows';
import { useCatalogView } from './useCatalog';
import CatalogTree from './CatalogTree';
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

const CatalogPane = ({
  target, draftId, shown, onFold, hostRef,
}) => {
  const base = `${getPrefix()}-sqlconsole-catalog`;
  const { key } = target;
  const view = useCatalogView(key);
  const [state, setState] = useState(() => recall(draftId, key));
  const [selected, setSelected] = useState(null);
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

  const latest = useRef(null);
  latest.current = { rows, expanded };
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
    return {
      select: setSelected,
      toggle,
      primary: row => row.expandable && toggle(row.id),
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
        onChange={e => setState(now => ({ ...now, query: e.target.value }))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setState(now => ({ ...now, query: '' }));
          }
        }}
      />
    </div>
    <CatalogTree rows={rows} selected={selected} scroll={state.scroll} on={on}/>
  </React.Fragment>;
};

/**
 * @param {Object} props
 * @param {import('../../../../lib/sqlconsole/catalog/target').CatalogTarget|null} props.target
 *   the tab's target; null when it has no complete connection. Stable while its key is.
 * @param {string} props.draftId
 * @param {boolean} props.shown       the tab is the one in front: nothing is asked of a tab that
 *   is not
 * @param {number} props.width
 * @param {boolean} props.folded      drawn as a rail, by choice or for lack of room
 * @param {(folded: boolean) => void} props.onFold   stable
 * @param {{current: {shell: Object}}} props.hostRef  stable; .current is new on each tab render
 */
const CatalogSidebar = ({
  target, draftId, shown, width, folded, onFold, hostRef,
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
        onFold={onFold}
        hostRef={hostRef}
      />
      : <React.Fragment>
        <div className={`${base}-head`}>
          <Icon type='fa-database'/>
          <Icon type='fa-angle-double-left' className={`${base}-action`} title={tr('fold')} onClick={() => onFold(true)}/>
        </div>
        <div className={`${base}-empty`}>{tr('noTarget')}</div>
      </React.Fragment>}
  </div>;
};

export default React.memo(CatalogSidebar);
