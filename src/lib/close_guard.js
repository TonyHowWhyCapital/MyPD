// The renderer half of the close gate, and the one function every "leave" calls:
//
//   askToLeave('closeProject').then(go => go && close());     // back to home
//
// The main process asks over IPC for every window close and quit (src/close_gate.js);
// connectCloseGate answers by calling the same function. This file owns one thing, the
// question in flight. Everything it asks about comes from the sources in lib/unsaved.js.
import React from 'react';
import { Button, FormatMessage, openModal } from 'components';
import { collectUnsaved, planQuestion, settleUnsaved } from './unsaved';

/**
 * What the user is leaving. It picks the wording and what the probes report.
 * @typedef {'quit' | 'closeWindow' | 'closeProject'} Purpose
 */

/** The same strings as CHANNELS in src/close_gate.js; a test keeps the two equal. */
const CH = {
  hello: 'close-gate:hello',
  query: 'close-gate:query',
  ping: 'close-gate:ping',
  alive: 'close-gate:alive',
  answer: 'close-gate:answer',
};

/** A write in flight is waited for this long, looking again at this interval. */
const WRITE_WAIT_MS = 1500;
const WRITE_POLL_MS = 100;

const text = (id, data) => FormatMessage.string({ id: `closeGuard.${id}`, data });
const later = ms => new Promise(resolve => setTimeout(resolve, ms));

const leavingOf = purpose => (purpose === 'closeProject' ? 'project' : 'window');

/** @type {{promise: Promise<boolean>, leaving: import('./unsaved').Leaving} | null} Owner: askToLeave. */
let inFlight = null;

/** True from the moment a question starts until its save, if any, has settled. */
export const isLeaving = () => inFlight !== null;

/**
 * Collects what would be lost. A write in flight (a save, a DDL apply) is waited for first, so
 * Cmd+S followed at once by Cmd+Q closes without a question.
 * @param {import('./unsaved').Leaving} leaving
 * @param {number} [polls]
 * @returns {Promise<import('./unsaved').UnsavedReport>}
 */
const collectAfterWrites = (leaving, polls = WRITE_WAIT_MS / WRITE_POLL_MS) => {
  const report = collectUnsaved(leaving);
  if (!report.blocked || polls === 0) return Promise.resolve(report);
  return later(WRITE_POLL_MS).then(() => collectAfterWrites(leaving, polls - 1));
};

/**
 * Every exit of Main.saveProject maps to one of two answers. Success, normal or Save As, calls
 * back `false` and the user goes on. Everything else calls back `true` and the user stays,
 * with the error the save already shows: validation refused, a write, backup or history
 * failure, a cancelled Save As, the PDM notice dismissed. `failed === false` is the answer;
 * dirtiness is not looked at again, because the store settles after the callback.
 * @param {import('./unsaved').SaveFn} save
 * @returns {Promise<boolean>}
 */
const runSave = save => new Promise((resolve) => {
  let reported = false;
  save((failed) => {
    if (reported) return;
    reported = true;
    // The thunk dispatches saveProjectSuccess, and updateProjectInfo after Save As, after it
    // calls back. Going on in the same tick would close the project before they ran, and they
    // would write into the project that comes next.
    setTimeout(() => resolve(!failed), 0);
  });
});

/**
 * What each kind of question shows, left to right. `label` is a key under
 * `closeGuard.window` or `closeGuard.project`; null is the plain Cancel button.
 * `answer` is what the button means; `byDefault` is what Enter presses.
 */
const SHAPES = {
  save: {
    intro: 'introSave',
    byDefault: 'save',
    buttons: [{ answer: 'save', label: 'save' }, { answer: 'discard', label: 'discard' }, { answer: 'cancel', label: null }],
  },
  saveWithLoss: {
    intro: 'introSaveWithLoss',
    byDefault: 'cancel',
    buttons: [{ answer: 'save', label: 'saveAndGo' }, { answer: 'discard', label: 'discardAndGo' }, { answer: 'cancel', label: null }],
  },
  loss: {
    intro: 'introLoss',
    byDefault: 'cancel',
    buttons: [{ answer: 'cancel', label: null }, { answer: 'discard', label: 'goAnyway' }],
  },
};

const Body = ({ question, family }) => (
  <div style={{ overflow: 'auto', padding: '5px 0px 15px 0px' }}>
    <div>{text(`${family}.${SHAPES[question.type].intro}`)}</div>
    {question.lines && <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>
      {question.lines.map(line => (
        <li key={`${line.id}:${line.data ? (line.data.name || line.data.count) : ''}`}>{text(line.id, line.data)}</li>))}
    </ul>}
  </div>
);

/**
 * One small dialog; it answers 'save', 'discard' or 'cancel' exactly once. Esc and the x are
 * Cancel. It sits above the loading mask, which a question about a running write is asked
 * over, and it does not count itself as an open dialog.
 * @param {import('./unsaved').Question} question
 * @param {Purpose} purpose
 * @returns {Promise<'save' | 'discard' | 'cancel'>}
 */
const showQuestion = (question, purpose) => new Promise((resolve) => {
  const shape = SHAPES[question.type];
  const family = purpose === 'closeProject' ? 'project' : 'window';
  let modal = null;
  let answered = false;
  const pick = answer => () => {
    if (answered) return;
    answered = true;
    modal && modal.close();
    resolve(answer);
  };
  modal = openModal(<Body question={question} family={family} />, {
    small: true,
    status: 'warring',
    plain: true,
    modalStyle: { zIndex: 1001 },
    title: text(`title.${purpose}.${question.type === 'loss' ? 'loss' : 'save'}`),
    onEnter: pick(shape.byDefault),
    onClose: pick('cancel'),
    buttons: shape.buttons.map(({ answer, label }) => (
      <Button
        key={answer}
        type={answer === shape.byDefault ? 'primary' : 'default'}
        onClick={pick(answer)}
      >
        {label ? text(`${family}.${label}`) : FormatMessage.string({ id: 'button.cancel' })}
      </Button>)),
  });
});

/**
 * @param {Purpose} purpose
 * @returns {Promise<boolean>}
 */
const decide = async (purpose) => {
  const leaving = leavingOf(purpose);
  // inputs that commit on blur must reach their owner before anybody looks
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  settleUnsaved();
  await later(0);
  const question = planQuestion(await collectAfterWrites(leaving));
  if (question.type === 'none') return true;
  const answer = await showQuestion(question, purpose);
  if (answer === 'save') return runSave(question.save);
  return answer === 'discard';
};

/**
 * Asks whatever has to be asked before the work in this window goes away. Resolves `true` to
 * go on, or `false` to stay, and `true` at once, with nothing on screen, when nothing would
 * be lost. One question at a time. A call while one is open gets that question's promise when
 * the same thing is going away. Otherwise it gets `false`: the question on screen was asked
 * about a project being left, lists what that loses and says so on its buttons, so its answer
 * is not an answer to the window closing. Never rejects: an unexpected error resolves `false`,
 * so a bug keeps the user in the app.
 * @param {Purpose} purpose
 * @returns {Promise<boolean>}
 */
export const askToLeave = (purpose) => {
  const leaving = leavingOf(purpose);
  if (inFlight) return inFlight.leaving === leaving ? inFlight.promise : Promise.resolve(false);
  const promise = decide(purpose)
    .catch(() => false)
    .then((go) => {
      inFlight = null;
      return go;
    });
  inFlight = { promise, leaving };
  return promise;
};

/** @type {WeakSet<Object>} the ipc objects that already have their listeners */
const wired = new WeakSet();

/**
 * Wires this window to the main-process gate. Home calls it on mount and when the language
 * changes, because the hello carries the texts of the "not responding" box. Listeners are
 * added once per ipc object; a later call only sends the hello again. Does nothing without ipc
 * (the web build).
 * @param {{send: Function, on: Function} | null} ipc  ipcRenderer
 */
export const connectCloseGate = (ipc) => {
  if (!ipc) return;
  if (!wired.has(ipc)) {
    wired.add(ipc);
    // answered before anything else, even while a dialog is open: the gate times this, not the user
    ipc.on(CH.ping, (e, { id }) => ipc.send(CH.alive, { id }));
    ipc.on(CH.query, (e, { id, intent }) => {
      ipc.send(CH.alive, { id });
      askToLeave(intent === 'quit' ? 'quit' : 'closeWindow')
        .then(go => ipc.send(CH.answer, { id, go }));
    });
  }
  ipc.send(CH.hello, {
    texts: {
      title: text('hung.title'),
      message: text('hung.message'),
      wait: text('hung.wait'),
      force: text('hung.force'),
    },
  });
};
