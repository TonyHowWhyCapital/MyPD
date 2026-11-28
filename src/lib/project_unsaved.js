// The one definition of "the project has unsaved changes" for anything that asks the user:
// what Save would write differs from what the project file holds.
//
// validateNeedSave compares object references. It never misses an edit, but it stays true when
// nothing differs any more (a new project, after an auto-save, an edit that was undone, a
// diagram or dictionary tab that wrote the same data back). So it is only the first test: when
// it says "untouched" that is final, and when it says "touched" the file decides.
import fs from 'fs';
import _ from 'lodash';
import { validateNeedSave, updateAllData } from './datasource_util';
import { isPdmFile } from './pdm';

// Stamped by the save thunk on every write (actions/core/index.js, `tempData`), so a
// difference in them is never the user's work.
export const STAMPS = ['updatedTime', 'version'];

/**
 * Whether writing `toWrite` would leave the file as `onDisk` already is. Pure.
 * `toWrite` goes through JSON first, so it is compared the way it would be stored (members
 * that are undefined are dropped). Key order does not matter, array order does, and STAMPS
 * are ignored at the top level.
 * @param {Object} toWrite  the project as Save would hand it to the writer
 * @param {Object} onDisk   the parsed project file
 * @returns {boolean}
 */
export const sameSaved = (toWrite, onDisk) => _.isEqual(
  _.omit(JSON.parse(JSON.stringify(toWrite)), STAMPS),
  _.omit(onDisk, STAMPS),
);

const readUtf8 = file => fs.readFileSync(file, 'utf8');

/**
 * @param {{dataSource: Object, info: string}} project  core.data and core.info ('' = no file yet)
 * @param {{readText?: (file: string) => string}} [io]  how the file is read, for tests
 * @returns {boolean} true = ask the user
 *
 * False in two cases only, so it is never silent about real work:
 * 1. validateNeedSave says untouched. That is today's rule.
 * 2. The file was read just now and equals `updateAllData(dataSource).dataSource`, the object
 *    Save builds before it writes. A save would write what is already there, so not saving
 *    loses nothing. This keeps no cache and trusts no bookkeeping, so it cannot be fooled by
 *    which writer ran last (Save, auto-save, the partial saves of the sidebar and Settings).
 * Everything that is not a clean "equal" asks: no file yet, a .pdm file (XML, there is no JSON
 * to compare with), a file that cannot be read or parsed, a merge that is refused, any error.
 * A project with a glossary link may still ask, because Save syncs the glossary before it
 * writes.
 *
 * It costs one synchronous read and parse of the file, and only when the cheap test already
 * said "touched". It is paid when a question is about to be asked, never while editing.
 */
export const projectUnsaved = ({ dataSource, info }, io = {}) => {
  if (!validateNeedSave(dataSource)) return false;
  if (!info || isPdmFile(info)) return true;
  try {
    const merged = updateAllData(dataSource);
    if (!merged.result.status) return true;
    const file = info.endsWith('.json') ? info : `${info}.json`;
    const text = (io.readText || readUtf8)(file);
    return !sameSaved(merged.dataSource, JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch (e) {
    return true;
  }
};
