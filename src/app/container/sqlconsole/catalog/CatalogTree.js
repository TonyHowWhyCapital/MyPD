// The rows of the tree, virtualised: a react-window FixedSizeList of 22 px rows, so 10 000 rows
// cost the forty that are drawn. The rows themselves come from lib/sqlconsole/catalog/rows.js; this
// file turns a row into elements and a key or a click into a call of `on`.
//
// The list is sized by addDomResize on its box, as the editor is, with an id of this tab: a tab
// that was display:none measures 0, and when it is shown again the observer says so and the list
// is drawn at its new size.
//
// Keys (the box has tabIndex 0; ace keeps its own keys inside the editor):
//   Up, Down, Home, End, PageUp, PageDown  move the selection (keyMove)
//   Right  open, or go to the first child   Left  close, or go to the parent
//   Enter  the primary action of the row    '/'  the search box
// A click selects, with Cmd or Ctrl it adds or takes away the row, with Shift it picks the rows up
// to it (Shift with Up and Down does too); a click on the caret opens or closes, a double click is
// Enter.
//
// `Row` is one component defined here, fed through itemData and keyed by row id, so a reload that
// keeps the ids keeps the DOM rows. A name is text, never markup: the part the search found is
// cut out of the string and drawn in its own element.

import React, {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { FixedSizeList } from 'react-window';
import { FormatMessage, Icon } from 'components';
import { getPrefix } from '../../../../lib/prefixUtil';
import { addDomResize, removeDomResize } from '../../../../lib/listener';
import { FOLDERS, KIND, NODE_ICONS } from '../../../../lib/sqlconsole/catalog/kinds';
import { CANCELLED } from '../../../../lib/sqlconsole/catalog/model';
import { keyMove } from '../../../../lib/sqlconsole/catalog/rows';
import { failureText } from './useCatalog';

export const ROW_HEIGHT = 22;
const INDENT = 14;

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.catalog.${id}`, data });

const KEY_ICON = { primary: NODE_ICONS.primaryColumn, foreign: NODE_ICONS.foreignColumn };

// the icon of a row, by what it stands for
const ICONS = {
  database: () => NODE_ICONS.database,
  schema: row => (row.expanded ? NODE_ICONS.groupOpen : NODE_ICONS.group),
  group: row => KIND[row.node.kind].icon,
  object: row => KIND[row.node.object.ref.kind].icon,
  folder: row => FOLDERS[row.node.folder].icon,
  column: row => KEY_ICON[row.node.column.key] || NODE_ICONS.column,
  index: () => NODE_ICONS.index,
  key: row => (row.node.key.type === 'primary' ? NODE_ICONS.primaryKey : NODE_ICONS.foreignKey),
};

// the text of a row that is not a name read from the database
const labelOf = row => (row.labelId ? FormatMessage.string({ id: row.labelId }) : row.label);

const Name = ({ text, match }) => (match
  ? <span>
    {text.slice(0, match[0])}<b>{text.slice(match[0], match[1])}</b>{text.slice(match[1])}
  </span>
  : <span>{text}</span>);

const Note = ({ row, base, on }) => {
  const { note } = row.node;
  const link = (id, run) => <a
    className={`${base}-note-link`}
    onClick={(e) => { e.stopPropagation(); run(); }}
  >{tr(`note.${id}`)}</a>;
  if (note.state === 'loading') {
    return <React.Fragment>
      <Icon type={NODE_ICONS.loading}/>
      <span>{tr('note.loading')}</span>{link('cancel', () => on.cancel(note.cancel))}
    </React.Fragment>;
  }
  if (note.state === 'failed') {
    const cancelled = note.failure.code === CANCELLED;
    return <React.Fragment>
      <Icon type={NODE_ICONS.failed} className={`${base}-failed`}/>
      <span className={`${base}-note-text`} title={failureText(note.failure)}>
        {cancelled ? tr('note.cancelled') : tr('note.failed', { message: failureText(note.failure) })}
      </span>
      {link('retry', () => on.ask(note.retry))}
    </React.Fragment>;
  }
  return <span className={`${base}-note-text`}>
    {tr(`note.${note.state}`, { shown: note.shown })}
  </span>;
};

const Row = React.memo(({ index, style, data }) => {
  const {
    rows, picked, on, base,
  } = data;
  const row = rows[index];
  const { node } = row;
  const indent = { ...style, paddingLeft: 6 + row.level * INDENT };
  if (node.type === 'note') {
    return <div className={`${base}-row ${base}-row-note`} style={indent}>
      <Note row={row} base={base} on={on}/>
    </div>;
  }
  const classes = [`${base}-row`, `${base}-row-${node.type}`];
  picked.has(row.id) && classes.push(`${base}-row-selected`);
  return <div
    className={classes.join(' ')}
    style={indent}
    draggable={!!on.draggable && on.draggable(row)}
    onClick={e => on.select(row.id, { toggle: e.metaKey || e.ctrlKey, range: e.shiftKey })}
    onDoubleClick={() => on.primary(row)}
    onContextMenu={e => on.menu && on.menu(e, row)}
    onDragStart={e => on.dragStart && on.dragStart(e, row)}
  >
    <span
      className={`${base}-caret`}
      onClick={(e) => { e.stopPropagation(); row.expandable && on.toggle(row.id); }}
    >{row.expandable && <Icon type={row.expanded ? 'fa-caret-down' : 'fa-caret-right'}/>}</span>
    <Icon type={ICONS[node.type](row)}/>
    <span className={`${base}-label`} title={row.label}><Name text={labelOf(row)} match={row.match}/></span>
    {row.count !== undefined && <span className={`${base}-count`}>{row.count}</span>}
    {row.detail && <span className={`${base}-detail`} title={row.detail}>{row.detail}</span>}
    {row.flags && row.flags.map(flag => <span key={flag} className={`${base}-flag`}>
      <span>{tr(`flag.${flag}`)}</span></span>)}
  </div>;
});

let sequence = 0;

/**
 * @param {Object} props
 * @param {import('../../../../lib/sqlconsole/catalog/rows').Row[]} props.rows
 * @param {string|null} props.selected   the row the keys move from
 * @param {Set<string>} props.picked       the rows that are selected
 * @param {number} props.scroll      where the list starts, in px
 * @param {Object} props.on          stable: select, toggle, primary, cancel, ask, scrolled,
 *   search, and optionally menu, dragStart, draggable
 */
const CatalogTree = ({
  rows, selected, picked, scroll, on,
}) => {
  const base = `${getPrefix()}-sqlconsole-catalog`;
  const box = useRef(null);
  const list = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    sequence += 1;
    const id = `sqlconsole-catalog-tree-${sequence}`;
    const dom = box.current;
    addDomResize(dom, id, rect => setSize({
      width: Math.floor(rect.width), height: Math.floor(rect.height),
    }));
    return () => removeDomResize(dom, id);
  }, []);
  const onKeyDown = useCallback((e) => {
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      on.search();
      return;
    }
    const found = rows.find(r => r.id === selected);
    if (e.key === 'Enter' && found) {
      e.preventDefault();
      // a read that failed is read again: its Retry is a link the keys do not reach
      const failedNote = found.node.type === 'note' && found.node.note.state === 'failed';
      failedNote ? on.ask(found.node.note.retry) : on.primary(found);
      return;
    }
    if (e.key.toLowerCase() === 'c' && (e.ctrlKey || e.metaKey) && found) {
      e.preventDefault();
      on.copy(found);
      return;
    }
    const move = keyMove(rows, selected, e.key, Math.max(1, Math.floor(size.height / ROW_HEIGHT)));
    if (move.select === null && move.toggle === null) {
      return;
    }
    e.preventDefault();
    move.toggle !== null && on.toggle(move.toggle);
    if (move.select !== null) {
      on.select(move.select, { range: e.shiftKey });
      list.current && list.current.scrollToItem(rows.findIndex(r => r.id === move.select));
    }
  }, [rows, selected, size.height]);
  return <div
    ref={box}
    className={`${base}-tree`}
    tabIndex={0}
    onKeyDown={onKeyDown}
  >
    {size.height > 0 && <FixedSizeList
      ref={list}
      height={size.height}
      width={size.width || '100%'}
      itemCount={rows.length}
      itemSize={ROW_HEIGHT}
      itemData={{
        rows, picked, on, base,
      }}
      itemKey={(index, data) => data.rows[index].id}
      initialScrollOffset={scroll}
      onScroll={({ scrollOffset }) => on.scrolled(scrollOffset)}
    >{Row}</FixedSizeList>}
  </div>;
};

export default React.memo(CatalogTree);
