import { useEffect, useRef } from 'react';
import { isMac, isRunKey, runKeyLabels } from '../../../lib/sqlconsole/run_key';

const MAC = isMac(typeof navigator !== 'undefined' && navigator.platform);
/** What the run chords are called here, the main one first. */
export const RUN_KEYS = runKeyLabels(MAC);

// The tab is what the user looks at: it has a size (a tab that is not in front has none) and
// nothing lies over its middle. A dialog, a drawer and the waiting mask are mounted on the body,
// over the page, so they are found there without this file knowing any of them.
const inFront = (root) => {
  const box = root.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) {
    return false;
  }
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return !!top && root.contains(top);
};

/**
 * A run chord calls `run`, once for each press, when it is pressed inside `rootRef`, or when
 * nothing holds the focus (the target is the body: after a save, after a dialog closed, after a
 * click on a tab header) and the tab is in front. A chord pressed in a dialog or in a field
 * outside the tab runs nothing. The listener is on the capture phase of the document, so a
 * chord that is taken never reaches the editor, the tree or the grid.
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
      const { target } = event;
      if (!(root.contains(target) || (target === document.body && inFront(root)))) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      // a held key repeats, and a repeat after a short run has ended would start it again
      !event.repeat && runRef.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [present]);
};
