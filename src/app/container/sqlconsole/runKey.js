import { useEffect, useRef } from 'react';
import { isMac, isRunKey, runKeyLabels } from '../../../lib/sqlconsole/run_key';

const MAC = isMac(typeof navigator !== 'undefined' && navigator.platform);
/** What the run chords are called here, the main one first. */
export const RUN_KEYS = runKeyLabels(MAC);

/**
 * The run chords pressed anywhere inside `rootRef` call `run`, once for each press. The listener
 * is on the capture phase, so the key never reaches the editor, the tree or the grid. A dialog
 * is mounted outside the root, so a key pressed in one runs nothing.
 * @param {{current: HTMLElement|null}} rootRef
 * @param {boolean} present  the root is the full tab (a tab with no connection has no editor)
 * @param {() => void} run   read at the time of the press
 */
export const useRunKey = (rootRef, present, run) => {
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const root = rootRef.current;
    if (!present || !root) {
      return undefined;
    }
    const onKeyDown = (event) => {
      if (!isRunKey(event, MAC)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      // a held key repeats, and a repeat after a short run has ended would start it again
      !event.repeat && runRef.current();
    };
    root.addEventListener('keydown', onKeyDown, true);
    return () => root.removeEventListener('keydown', onKeyDown, true);
  }, [present]);
};
