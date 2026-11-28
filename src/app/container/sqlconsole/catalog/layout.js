// The sidebar's place in the tab: its width, whether the user folded it, and how much of that the
// tab can grant. ui_state key `sqlConsole.sidebar` = {width?: number, folded?: boolean}: a key of
// its own, so the double click on the editor/result bar (which empties `sqlConsole.layout`)
// leaves the sidebar alone, and a double click on the sidebar's own bar drops only its width.
//
// Kept for the user: the width (written when a drag ends) and the fold (written on click).
// Nothing read from a database is kept here: ui_state is one world-readable file shared by every
// project, and a table name of a client database does not belong in it.
//
// The stored width is a wish; what is drawn is clamped against the width of the tab's body, which
// is measured on every resize (the tab may be display:none at mount: a width of 0 means "not
// measured yet" and the wish is drawn until a real width arrives). A body narrower than the
// sidebar, the editor's least width and the bar draws the sidebar as a rail without writing
// `folded`: widening the window brings it back.

import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { clampSize } from '../../../../components/splitter';
import { addDomResize, removeDomResize } from '../../../../lib/listener';
import { getUiState, setUiState } from '../../../../lib/middle';

export const SIDEBAR_KEY = 'sqlConsole.sidebar';
export const DEFAULT_WIDTH = 240;
export const MIN_WIDTH = 160;
// least width left to the editor and the results
export const KEEP_WIDTH = 320;
const BAR = 25;
export const RAIL_WIDTH = 26;

/**
 * What is drawn, for a stored wish and the width of the tab's body. Pure.
 * @param {{width?: number, folded?: boolean}} saved
 * @param {number} bodyWidth   0 while the tab is hidden or not measured
 * @returns {{width: number, folded: boolean}}   folded: a rail, by choice or for lack of room
 */
export const sidebarPlace = (saved, bodyWidth) => ({
  width: clampSize(Number.isFinite(saved.width) && saved.width > 0 ? saved.width : DEFAULT_WIDTH,
    MIN_WIDTH, bodyWidth || Infinity, KEEP_WIDTH),
  folded: saved.folded === true || (bodyWidth > 0 && bodyWidth < MIN_WIDTH + KEEP_WIDTH + BAR),
});

const read = () => {
  const saved = getUiState(SIDEBAR_KEY, {});
  return saved && typeof saved === 'object' ? saved : {};
};

/**
 * @param {string} id        an id of this tab for addDomResize, which keeps one callback per id
 * @param {boolean} present  the body is in the tab (a tab with no connection has none)
 * @returns {{bodyRef: Object, width: number, folded: boolean, chosenFolded: boolean,
 *   min: number, keep: number, onSize: (px: number|null) => void,
 *   setFolded: (folded: boolean) => void}}
 */
export const useSidebarLayout = (id, present) => {
  const [saved, setSaved] = useState(read);
  const savedRef = useRef(saved);
  const [bodyWidth, setBodyWidth] = useState(0);
  const bodyRef = useRef(null);
  useEffect(() => {
    const box = bodyRef.current;
    if (!present || !box) {
      return undefined;
    }
    const key = `sqlconsole-sidebar-${id}`;
    addDomResize(box, key, rect => setBodyWidth(Math.round(rect.width)));
    return () => removeDomResize(box, key);
  }, [present]);
  const write = useCallback((change) => {
    const next = { ...savedRef.current, ...change };
    Object.keys(next).forEach(key => next[key] === undefined && delete next[key]);
    savedRef.current = next;
    setSaved(next);
    setUiState(SIDEBAR_KEY, next);
  }, []);
  const onSize = useCallback(px => write({ width: px === null ? undefined : px }), [write]);
  const setFolded = useCallback(folded => write({ folded }), [write]);
  const place = sidebarPlace(saved, bodyWidth);
  return {
    bodyRef,
    ...place,
    chosenFolded: saved.folded === true,
    min: MIN_WIDTH,
    keep: KEEP_WIDTH,
    onSize,
    setFolded,
  };
};
