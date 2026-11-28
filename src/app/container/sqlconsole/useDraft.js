// The draft of one query tab: read once when the tab opens, held in state, written back a moment
// after the last change, at once when a run starts, when the tab goes and when the window
// closes. This tab is the only writer of its draft. While it is in front it also keeps the
// project's target (lib/sqlconsole/drafts.js) where its draft points, so the next tab opened with
// nothing kept starts there.
import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { userDataDir } from '../../../lib/middle';
import { draftDir, openDrafts } from '../../../lib/sqlconsole/drafts';

export const SAVE_AFTER = 800;

/**
 * @param {string} projectFile  '' before the first save: the draft then lasts as long as the window
 * @param {string} draftId
 * @param {boolean} inFront  the tab is the one shown
 * @returns {{draft: Object, update: (patch: Object) => void, flush: () => void}}
 *   draft: {id, text, connKey, database, maxRows} of lib/sqlconsole/drafts.js
 *   update merges a patch; flush writes what there is now, without waiting
 */
const useDraft = (projectFile, draftId, inFront) => {
  const fileRef = useRef(projectFile);
  fileRef.current = projectFile;
  const storeOf = () => openDrafts(draftDir(userDataDir(), fileRef.current));
  const [draft, setDraft] = useState(() => storeOf().read(draftId));
  const latest = useRef(draft);
  const timer = useRef(null);
  const dirty = useRef(false);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    if (dirty.current) {
      dirty.current = false;
      storeOf().write(latest.current);
    }
  }, []);
  const update = useCallback((patch) => {
    latest.current = { ...latest.current, ...patch };
    dirty.current = true;
    setDraft(latest.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_AFTER);
  }, []);
  // a project saved under a new name takes the drafts of its open tabs along; one that had no
  // file before leaves nothing behind for the next project without a file
  const movedFrom = useRef(projectFile);
  useEffect(() => {
    if (!movedFrom.current && projectFile) {
      openDrafts('').point({ connKey: '', database: '' });
    }
    if (movedFrom.current !== projectFile && latest.current.text.trim()) {
      if (!movedFrom.current) {
        openDrafts(draftDir(userDataDir(), '')).write({ ...latest.current, text: '' });
      }
      dirty.current = true;
      flush();
    }
    movedFrom.current = projectFile;
  }, [projectFile]);
  // after the effect above, so a project saved under a new name is pointed in its new directory
  useEffect(() => {
    if (inFront) {
      storeOf().point({ connKey: draft.connKey, database: draft.database });
    }
  }, [inFront, draft.connKey, draft.database, projectFile]);
  useEffect(() => {
    // closing the window unmounts nothing
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);
  return { draft, update, flush };
};

export default useDraft;
