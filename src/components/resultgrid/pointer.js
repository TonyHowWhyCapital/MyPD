// What the mouse does to the selection of the result grid: a press picks, and moving over other
// cells or row numbers with the button held takes the span from the pressed one. Selecting moves
// from the click to the press, so a drag can start at once; a click then has nothing left to do.
import { useCallback, useEffect, useRef } from 'react';
import { isMac } from '../../lib/sqlconsole/run_key';
import { merge, pick, span } from '../../lib/sqlconsole/grid_select';

/**
 * @param {{shape: Object, selection: Object|null, setSelection: Function}} options
 *   shape: as lib/sqlconsole/grid_select.js takes it
 * @returns {{press: Function, enter: Function}}
 *   press(event, target): the left button went down on a target
 *   enter(target): the pointer moved onto a target
 */
const usePointer = ({ shape, selection, setSelection }) => {
  // a drag in progress: where it started and what was selected then (only when it adds to that)
  const drag = useRef(null);
  const release = useRef(null);
  useEffect(() => () => release.current && release.current(), []);
  const press = useCallback((e, target) => {
    // the other buttons open the menu; with Ctrl on macOS the left one does too
    if (e.button !== 0) {
      return;
    }
    const mac = isMac(navigator.platform);
    if (mac && e.ctrlKey) {
      return;
    }
    const add = mac ? e.metaKey : e.ctrlKey;
    setSelection(pick(selection, target, { add, extend: e.shiftKey }, shape));
    if (release.current) {
      release.current();
    }
    // a range made with Shift is done: a hand that slips onto the next cell must not turn it into
    // a span from where it was pressed
    if (target.kind === 'all' || e.shiftKey) {
      return;
    }
    drag.current = { from: target, base: add ? selection : null };
    const stop = () => {
      drag.current = null;
      release.current = null;
      document.removeEventListener('mouseup', stop);
    };
    release.current = stop;
    // anywhere: the button may go up outside the grid
    document.addEventListener('mouseup', stop);
  }, [selection, shape, setSelection]);
  const enter = useCallback((target) => {
    const started = drag.current;
    // from a cell onto a row number or the other way round changes nothing
    if (started && started.from.kind === target.kind) {
      setSelection(merge(started.base, span(started.from, target, shape)));
    }
  }, [shape, setSelection]);
  return { press, enter };
};

export default usePointer;
