// The top row of the result grid: the corner, and a heading for every column in the view's order.
// A heading sorts (its mark), moves (it is dragged onto another) and resizes (its right edge is
// dragged, or double-clicked for the best width). Every column is named by its place in the
// result, so what is drawn where does not change which column a sort, a drag or a width is about.
import React, { useCallback, useRef } from 'react';
import { FormatMessage } from 'components';
import { SortMark } from '../gridview';
import { moveColumn, toggleSort } from '../../lib/grid_util';

// a drag over the first or last pixels of the visible header scrolls it a step; the browser keeps
// firing dragover while the pointer rests, so no timer is needed
const EDGE = 40;
const STEP = 24;
const DROP = ['drop-before', 'drop-after'];

const tip = id => FormatMessage.string({ id: `gridView.${id}` });

const unmark = el => el && el.classList.remove(...DROP);

const classes = (...names) => names.filter(n => n).join(' ');

/**
 * @param {{base: string, columns: Object[], view: Object, onView: Function, widths: number[],
 *   height: number, numberWidth: number, width: number, total: number, headRef: {current: Element},
 *   selected: boolean, press: Function, openMenu: Function, resize: Function, fit: Function,
 *   scrollBy: (dx: number) => void}} props
 *   width: of the header beside the corner; total: of all the columns; selected: the corner is
 *   the selection; press(event, target): the corner was pressed; resize(place, px): sets the
 *   width of the column; fit(places): sets the best width of those columns; scrollBy: scrolls
 *   the grid, and the header with it
 */
const Head = ({
  base, columns, view, onView, widths, height, numberWidth, width, total, headRef, selected,
  press, openMenu, resize, fit, scrollBy,
}) => {
  const dragging = useRef(null);
  const toggle = useCallback(key => onView({ ...view, sorts: toggleSort(view.sorts, key) }),
    [view, onView]);
  const resizeFrom = (e, at) => {
    e.preventDefault();
    e.stopPropagation();
    const from = e.clientX;
    const start = widths[at];
    const move = ev => resize(at, start + ev.clientX - from);
    const stop = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', stop);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', stop);
  };
  const dragProps = at => ({
    draggable: true,
    onDragStart: (e) => {
      dragging.current = at;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', columns[at].name);
    },
    onDragOver: (e) => {
      if (dragging.current === null) {
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragging.current !== at) {
        const after = view.order.indexOf(dragging.current) < view.order.indexOf(at);
        e.currentTarget.classList.add(DROP[after ? 1 : 0]);
        e.currentTarget.classList.remove(DROP[after ? 0 : 1]);
      }
    },
    onDragLeave: e => !e.currentTarget.contains(e.relatedTarget) && unmark(e.currentTarget),
    onDragEnd: () => {
      dragging.current = null;
      headRef.current.querySelectorAll(`.${DROP.join(',.')}`).forEach(unmark);
    },
    onDrop: (e) => {
      e.preventDefault();
      unmark(e.currentTarget);
      const next = moveColumn(view.order, dragging.current, at);
      dragging.current = null;
      if (next !== view.order) {
        onView({ ...view, order: next });
      }
    },
  });
  const overEdge = (e) => {
    if (dragging.current === null) {
      return;
    }
    const rect = headRef.current.getBoundingClientRect();
    if (e.clientX < rect.left + EDGE) {
      scrollBy(-STEP);
    } else if (e.clientX > rect.right - EDGE) {
      scrollBy(STEP);
    }
  };
  return <div className={`${base}-top`} style={{ height }}>
    <div
      className={classes(`${base}-corner`, selected && `${base}-number-on`)}
      style={{ width: numberWidth }}
      onMouseDown={e => press(e, { kind: 'all' })}
      onContextMenu={e => openMenu(e, { kind: 'all' })}
    >
      #
    </div>
    <div
      ref={headRef}
      className={`${base}-head`}
      style={{ width }}
      onDragOver={overEdge}
    >
      <div className={`${base}-head-row`} style={{ width: total }}>
        {view.order.map((at) => {
          const c = columns[at];
          return <div
            key={at}
            className={`${base}-head-cell`}
            style={{ width: widths[at] }}
            title={`${c.typeName ? `${c.name} (${c.typeName})` : c.name}\n${tip('dragTip')}`}
            {...dragProps(at)}
          >
            <span className={`${base}-head-name`}>{c.name}</span>
            <SortMark sorts={view.sorts} columnKey={at} onToggle={toggle} />
            <i
              className={`${base}-resizer`}
              title={tip('resizeTip')}
              draggable
              onDragStart={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={e => resizeFrom(e, at)}
              onClick={e => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                fit([at]);
              }}
            />
          </div>;
        })}
      </div>
    </div>
  </div>;
};

export default Head;
