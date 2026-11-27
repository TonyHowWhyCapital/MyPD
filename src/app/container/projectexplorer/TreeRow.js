import React from 'react';
import { FormatMessage, Icon } from 'components';
import { categoryOf } from '../../../lib/project_explorer';

const t = (id, data) => FormatMessage.string({ id: `projectExplorer.${id}`, data });
const INDENT = 14;
const NOTE_ID = { loading: 'loading', error: 'loadFail', pdm: 'pdmNote' };

const rowIcon = (row) => {
  switch (row.node.kind) {
    case 'group': return row.expanded ? 'fa-folder-open-o' : 'fa-folder-o';
    case 'ungrouped': return row.expanded ? 'fa-folder-open-o' : 'fa-folder-o';
    case 'project': return row.current ? 'fa-circle' : 'fa-circle-o';
    case 'cover': return 'fa-home';
    case 'category': return categoryOf(row.node.key).icon;
    default: return '';
  }
};

const rowName = (row) => {
  switch (row.node.kind) {
    case 'ungrouped': return t('ungrouped');
    case 'cover': return FormatMessage.string({ id: 'project.homeCover' });
    case 'category': return FormatMessage.string({ id: categoryOf(row.node.key).labelId });
    default: return row.name;
  }
};

export default React.memo(({
  currentPrefix, row, selected, dragging, dropTarget, onToggle, onClick, onDoubleClick, onContextMenu,
  onDragStart, onDragEnd, onDragOver, onDrop,
}) => {
  const { node } = row;
  const base = `${currentPrefix}-project-explorer-row`;
  const style = { paddingLeft: 8 + row.level * INDENT };
  if (node.kind === 'note') {
    return <div
      className={`${base} ${base}-note`}
      style={style}
      onDragOver={e => onDragOver(e, row)}
      onDrop={e => onDrop(e, row)}
    >{t(NOTE_ID[row.status])}</div>;
  }
  const classes = [base, `${base}-${node.kind}`];
  if (row.current) classes.push(`${base}-current`);
  if (row.missing) classes.push(`${base}-missing`);
  if (selected) classes.push(`${base}-selected`);
  if (dragging) classes.push(`${base}-dragging`);
  if (dropTarget) classes.push(`${base}-drop-target`);
  const showCount = node.kind === 'category' || node.kind === 'group' || node.kind === 'ungrouped';
  return <div
    className={classes.join(' ')}
    style={style}
    title={node.kind === 'project' ? row.history.path : undefined}
    onClick={e => onClick(e, row)}
    onDoubleClick={e => onDoubleClick(e, row)}
    onContextMenu={e => onContextMenu(e, row)}
    draggable={node.kind === 'project'}
    onDragStart={e => onDragStart(e, row)}
    onDragEnd={onDragEnd}
    onDragOver={e => onDragOver(e, row)}
    onDrop={e => onDrop(e, row)}
  >
    <span
      className={`${base}-arrow`}
      onClick={(e) => {
        if (row.expandable) {
          e.stopPropagation();
          onToggle(row);
        }
      }}
    >
      {row.expandable && <Icon type={row.expanded ? 'fa-angle-down' : 'fa-angle-right'} />}
    </span>
    {rowIcon(row) && <Icon type={rowIcon(row)} className={`${base}-icon`} />}
    <span className={`${base}-name`}>{rowName(row)}</span>
    {showCount && <span className={`${base}-count`}>{row.count}</span>}
    {row.current && <span className={`${base}-badge`}>{t('current')}</span>}
    {row.missing && <span className={`${base}-badge ${base}-badge-missing`}>{t('missing')}</span>}
  </div>;
});
