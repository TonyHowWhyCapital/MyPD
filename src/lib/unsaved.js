// The one model of "what would be lost if this window went away now".
// Anything that holds work registers a source while it exists. The close guard asks every
// source and never learns their names. No Electron and no `components` in here, so the model
// and the plan run under node and hooks that import this file stay light.
import React, { useContext, useEffect, useRef } from 'react';

/**
 * What is going away. `window`: the window or the whole app. `project`: only the open project
 * (back to home), so SQL text kept in memory for a project without a file is not lost then.
 * @typedef {'window' | 'project'} Leaving
 */

/**
 * Saves the open project the way the user's Save does and calls `done(failed)`, once.
 * @typedef {(done: (failed: boolean) => void) => void} SaveFn
 */

/**
 * One thing a source reports.
 * - `project`: the open project differs from its file and can be saved. Only the project
 *   source reports it, and never in a read-only window.
 * - `draft`: input that no project save reaches.
 * - `running`: work that closing stops. `blocksSave`: a write is in flight, so a save now
 *   would race it.
 * - `dialog`: an open dialog or drawer that may hold input that was not applied.
 * `label` names the thing for the question; without one it is counted, not named.
 * @typedef {{kind: 'project', save: SaveFn}
 *   | {kind: 'draft', label?: string}
 *   | {kind: 'running', label?: string, blocksSave?: boolean}
 *   | {kind: 'dialog', label?: string}} Finding
 */

/**
 * `probe` is synchronous and has no side effects. `settle` pushes state that waits on a timer
 * to its owner, before anybody probes.
 * @typedef {Object} UnsavedSource
 * @property {(leaving: Leaving) => (Finding | Finding[] | null | undefined)} probe
 * @property {() => void} [settle]
 */

/**
 * The merged findings. Derived on every ask, never stored. Each list holds one entry per
 * finding; '' is a finding without a name.
 * @typedef {Object} UnsavedReport
 * @property {SaveFn | null} save    set iff the project has unsaved changes
 * @property {boolean} blocked       a write is in flight
 * @property {string[]} drafts
 * @property {string[]} running
 * @property {string[]} dialogs
 */

/**
 * One line of the question. `id` is a key under `closeGuard.line`, `data` its values.
 * @typedef {{id: string, data?: Object}} Line
 */

/**
 * What to ask. `none` means close at once.
 * @typedef {{type: 'none'}
 *   | {type: 'save', save: SaveFn}
 *   | {type: 'loss', lines: Line[]}
 *   | {type: 'saveWithLoss', save: SaveFn, lines: Line[]}} Question
 */

/** @type {Set<UnsavedSource>} Owner: registerUnsaved, which is the only writer. */
const sources = new Set();

/**
 * @param {UnsavedSource} source
 * @returns {() => void} unregister; calling it twice is harmless
 */
export const registerUnsaved = (source) => {
  const entry = { probe: source.probe, settle: source.settle };
  sources.add(entry);
  return () => { sources.delete(entry); };
};

/**
 * What a dialog hands to its content: a way to say "I speak for this whole dialog".
 * null outside a dialog.
 * @type {React.Context<{claim: () => (() => void)} | null>}
 */
export const DialogScope = React.createContext(null);

/**
 * A component's work, for as long as it is mounted. `probe` and `settle` are read through a
 * ref, so they always see the latest render; the registration happens once.
 * `wholeDialog`: this component knows everything that can be typed in the dialog it is shown
 * in, so that dialog's coarse "something may be typed here" line is dropped in favour of this
 * probe. Leave it off for a component that covers only part of a dialog. Ignored outside one.
 * @param {UnsavedSource['probe']} probe
 * @param {UnsavedSource['settle']} [settle]
 * @param {{wholeDialog?: boolean}} [options]
 */
export const useUnsaved = (probe, settle, options) => {
  const latest = useRef({ probe, settle });
  latest.current = { probe, settle };
  const scope = useContext(DialogScope);
  const wholeDialog = !!(options && options.wholeDialog);
  useEffect(() => {
    const release = wholeDialog && scope ? scope.claim() : null;
    const unregister = registerUnsaved({
      probe: leaving => latest.current.probe(leaving),
      settle: () => latest.current.settle && latest.current.settle(),
    });
    return () => {
      unregister();
      release && release();
    };
  }, []);
};

/**
 * Called by openModal and openDrawer for every dialog that is not plain. While the dialog is
 * open it counts as a `dialog` finding, whatever it holds: a dialog nobody taught about the
 * guard is still never closed over silently. Content that claims the dialog replaces that
 * coarse finding with its own.
 * @param {() => string} label  read at ask time, so a title that changes is current
 * @returns {{scope: {claim: () => (() => void)}, end: () => void}}
 *   scope: the value for DialogScope.Provider. end: call when the dialog is removed.
 */
export const openDialogSource = (label) => {
  let claims = 0;
  const end = registerUnsaved({
    probe: () => (claims > 0 ? null : { kind: 'dialog', label: label() }),
  });
  const claim = () => {
    claims += 1;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        claims -= 1;
      }
    };
  };
  return { scope: { claim }, end };
};

/**
 * The text of a dialog title, which may be a string or an element holding an icon and a text.
 * @param {*} node
 * @returns {string}
 */
export const titleText = (node) => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(titleText).join('');
  return node && node.props ? titleText(node.props.children) : '';
};

/** Runs every `settle`. A throwing settle is skipped: the probes after it still report. */
export const settleUnsaved = () => {
  sources.forEach((source) => {
    try {
      source.settle && source.settle();
    } catch (e) {
      // the probe of the same source still runs and reports what it sees
    }
  });
};

/** How each kind of finding joins the report. */
const MERGE = {
  project: (report, finding) => {
    // one project exists; a second claim to be it is a bug, and a bug must not be silent
    if (report.save || typeof finding.save !== 'function') report.drafts.push('');
    else report.save = finding.save;
  },
  draft: (report, finding) => { report.drafts.push(finding.label || ''); },
  running: (report, finding) => {
    report.running.push(finding.label || '');
    if (finding.blocksSave) report.blocked = true;
  },
  dialog: (report, finding) => { report.dialogs.push(finding.label || ''); },
};

/**
 * Asks every source. A source that throws, and a finding of a kind nobody knows, are reported
 * as an unnamed draft, never dropped: a bug in a probe costs a false alarm, not false silence.
 * @param {Leaving} leaving
 * @returns {UnsavedReport}
 */
export const collectUnsaved = (leaving) => {
  /** @type {UnsavedReport} */
  const report = { save: null, blocked: false, drafts: [], running: [], dialogs: [] };
  sources.forEach((source) => {
    let found;
    try {
      found = source.probe(leaving);
    } catch (e) {
      report.drafts.push('');
      return;
    }
    [].concat(found || []).forEach((finding) => {
      const merge = finding && Object.prototype.hasOwnProperty.call(MERGE, finding.kind)
        ? MERGE[finding.kind] : null;
      if (merge) merge(report, finding);
      else report.drafts.push('');
    });
  });
  return report;
};

/**
 * One line per distinct name, and one line counting the findings that have none.
 * @param {string[]} labels
 * @param {string} named     line id for a named finding
 * @param {string} unnamed   line id for the unnamed ones
 * @returns {Line[]}
 */
const linesOf = (labels, named, unnamed) => {
  const names = [...new Set(labels.filter(Boolean))];
  const count = labels.filter(label => !label).length;
  return [
    ...names.map(name => ({ id: named, data: { name } })),
    ...(count ? [{ id: unnamed, data: { count } }] : []),
  ];
};

/**
 * From the report to the question. Pure.
 *
 * | project unsaved | write in flight | other findings | question      |
 * |-----------------|-----------------|----------------|---------------|
 * | no              | -               | none           | none          |
 * | yes             | no              | none           | save          |
 * | no              | -               | some           | loss          |
 * | yes             | no              | some           | saveWithLoss  |
 * | yes             | yes             | any            | loss, the project as a line |
 *
 * @param {UnsavedReport} report
 * @returns {Question}
 */
export const planQuestion = (report) => {
  const lines = [
    ...(report.save && report.blocked ? [{ id: 'lineProject' }] : []),
    ...linesOf(report.drafts, 'lineDraft', 'lineDraftUnnamed'),
    ...linesOf(report.running, 'lineRunning', 'lineRunningUnnamed'),
    ...linesOf(report.dialogs, 'lineDialog', 'lineDialogUnnamed'),
  ];
  const savable = report.save && !report.blocked;
  if (savable) {
    return lines.length ? { type: 'saveWithLoss', save: report.save, lines } : { type: 'save', save: report.save };
  }
  return lines.length ? { type: 'loss', lines } : { type: 'none' };
};

/** Test-only: the registry is module state. */
export const resetUnsavedForTest = () => sources.clear();
