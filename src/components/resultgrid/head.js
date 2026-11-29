// The top row of the result grid: the corner, and a heading for every column in the view's order.
// A heading sorts (its mark), moves (it is dragged onto another) and resizes (its right edge is
// dragged, or double-clicked for the best width). Every column is named by its place in the
// result, so what is drawn where does not change which column a sort, a drag or a width is about.
import React, { useCallback, useEffect, useRef } from 'react';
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
 *   selected: boolean, near: ReadonlySet<number>, press: Function, openMenu: Function,
 *   openHeadMenu: Function, resize: Function, fit: Function, scrollBy: (dx: number) => void}} props
 *   width: of the header beside the corner; total: of all the columns; selected: the corner is
 *   the selection; near: the columns that hold a selected cell, whose headings are marked;
 *   press(event, target): the corner was pressed; openHeadMenu(event, place): the menu of the
 *   column at that place of the result; resize(place, px): sets the width of the column;
 *   fit(places): sets the best width of those columns; scrollBy: scrolls the grid, and the header
 *   with it
 */
const Head = ({
  base, columns, view, onView, widths, height, numberWidth, width, total, headRef, selected,
  near, press, openMenu, openHeadMenu, resize, fit, scrollBy,
}) => {
  const dragging = useRef(null);
  // the heading that shows the bar, {el, at}: a drop anywhere on the header lands by it. The
  // header scrolls under a pointer at its edge, so the element under the pointer at the drop may
  // be one that no dragover has reached, and the column must still land where the bar said.
  const marked = useRef(null);
  // the end of a resize in progress, which must not outlive the grid
  const stopResize = useRef(null);
  useEffect(() => () => stopResize.current && stopResize.current(), []);
  const toggle = useCallback(key => onView({ ...view, sorts: toggleSort(view.sorts, key) }),
    [view, onView]);
  const resizeFrom = (e, at) => {
    e.preventDefault();
    e.stopPropagation();
    const from = e.clientX;
    const start = widths[at];
    const move = ev => resize(at, start + ev.clientX - from);
    const stop = () => {
      stopResize.current = null;
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', stop);
    };
    stopResize.current = stop;
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', stop);
  };
  const clearMark = () => {
    unmark(marked.current && marked.current.el);
    marked.current = null;
  };
  const headingOf = (el) => {
    const cell = el && el.closest && el.closest(`.${base}-head-cell`);
    return cell && headRef.current.contains(cell)
      ? { el: cell, at: Number(cell.dataset.at) } : null;
  };
  const mark = (heading) => {
    if (marked.current && marked.current.el !== heading.el) {
      unmark(marked.current.el);
    }
    // over its own heading a drop moves nothing, so no bar
    if (heading.at === dragging.current) {
      marked.current = null;
      return;
    }
    const after = view.order.indexOf(dragging.current) < view.order.indexOf(heading.at);
    heading.el.classList.add(DROP[after ? 1 : 0]);
    heading.el.classList.remove(DROP[after ? 0 : 1]);
    marked.current = heading;
  };
  const dragProps = at => ({
    draggable: true,
    'data-at': at,
    onDragStart: (e) => {
      dragging.current = at;
      clearMark();
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', columns[at].name);
    },
    onDragEnd: () => {
      dragging.current = null;
      clearMark();
    },
  });
  // The header, not each heading, takes the drag in: a dragenter left uncanceled on an element
  // the scroll brought under the pointer makes the browser drop nothing. Something dragged that
  // is not a column of this grid is not taken.
  const take = (e) => {
    if (dragging.current === null) {
      return false;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    return true;
  };
  const overEdge = (e) => {
    const rect = headRef.current.getBoundingClientRect();
    if (e.clientX < rect.left + EDGE) {
      scrollBy(-STEP);
    } else if (e.clientX > rect.right - EDGE) {
      scrollBy(STEP);
    }
  };
  const headEvents = {
    onDragEnter: take,
    onDragOver: (e) => {
      if (!take(e)) {
        return;
      }
      const heading = headingOf(e.target);
      if (heading) {
        mark(heading);
      }
      overEdge(e);
    },
    // only leaving the header takes the bar away: inside it the next heading's dragover moves it
    onDragLeave: e => !e.currentTarget.contains(e.relatedTarget) && clearMark(),
    onDrop: (e) => {
      if (dragging.current === null) {
        return;
      }
      e.preventDefault();
      const heading = marked.current || headingOf(e.target);
      const from = dragging.current;
      dragging.current = null;
      clearMark();
      const next = heading ? moveColumn(view.order, from, heading.at) : view.order;
      if (next !== view.order) {
        onView({ ...view, order: next });
      }
    },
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
      {...headEvents}
    >
      <div className={`${base}-head-row`} style={{ width: total }}>
        {view.order.map((at) => {
          const c = columns[at];
          return <div
            key={at}
            className={classes(`${base}-head-cell`, near.has(at) && `${base}-head-cell-near`)}
            style={{ width: widths[at] }}
            title={`${c.typeName ? `${c.name} (${c.typeName})` : c.name}\n${tip('dragTip')}`}
            onContextMenu={e => openHeadMenu(e, at)}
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
