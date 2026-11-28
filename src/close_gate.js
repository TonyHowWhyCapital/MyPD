/* eslint-disable */
// Plain CommonJS, and no Electron import: main.js hands it the few Electron calls it needs, so
// tests drive it under node with fakes. The production build copies it beside main.js.
//
// One gate per main BrowserWindow. It is the only place that decides whether a close or a quit
// may go ahead. It asks the renderer and never looks at project state itself.

/**
 * Why the window is going away. `quit` resumes with app.quit() and `close` with win.close(),
 * so Cmd+Q stays a quit and Cmd+W on macOS stays a window close.
 * @typedef {'close' | 'quit'} Intent
 */

/**
 * The gate's whole state. Exactly one variant at a time; every handler is a transition.
 *
 * - `unloaded`: no renderer has said hello since the last navigation. Nothing can be open, so
 *   every request passes.
 * - `idle`: the renderer is loaded and nobody is asking.
 * - `asking`: a question is out. `query` is its id and `probe` the id of the latest message
 *   (query or ping) that the renderer must acknowledge; `alive` turns true when it does.
 *   `native` is true while the "not responding" box is up.
 * - `released`: the answer was "go", or the user forced it. Every request passes.
 * - `gone`: the renderer process died. Its state is lost already, so every request passes.
 *
 * @typedef {{phase: 'unloaded'}
 *   | {phase: 'idle'}
 *   | {phase: 'asking', query: number, probe: number, intent: Intent, alive: boolean,
 *      native: boolean}
 *   | {phase: 'released', intent: Intent}
 *   | {phase: 'gone'}} GateState
 */

/**
 * Texts for the "not responding" box, in the renderer's language. The renderer sends them with
 * its hello, so the gate can still speak when the renderer can't.
 * @typedef {{title: string, message: string, wait: string, force: string}} HungTexts
 */

/**
 * What the gate may do to the world. main.js builds this from `win`, `app` and `dialog`.
 * @typedef {Object} GatePorts
 * @property {(channel: string, payload: {id: number, intent: Intent}) => void} send
 *   to the window's webContents
 * @property {() => void} closeWindow    win.close(); runs the page's beforeunload (draft flush)
 * @property {() => void} quitApp        app.quit()
 * @property {() => void} destroyWindow  win.destroy(); only after the user forced it
 * @property {() => void} focusWindow    bring the window, and the question in it, to the front
 * @property {(texts: HungTexts) => Promise<'wait' | 'force'>} askNative
 *   dialog.showMessageBox on the window; default and cancel are 'wait'
 * @property {(fn: () => void, ms: number) => any} setTimer
 * @property {(handle: any) => void} clearTimer
 */

/** How long a live renderer may take to acknowledge a message. It never limits the user. */
const ALIVE_WITHIN_MS = 3000;

/**
 * Channel names. src/lib/close_guard.js keeps the same list by value, because the renderer
 * bundle cannot require this file in a packaged build; a test keeps the two equal.
 */
const CHANNELS = {
  hello: 'close-gate:hello', // renderer to main {texts: HungTexts}
  query: 'close-gate:query', // main to renderer {id, intent}
  ping: 'close-gate:ping', // main to renderer {id, intent}
  alive: 'close-gate:alive', // renderer to main {id}, for a query and a ping alike
  answer: 'close-gate:answer', // renderer to main {id, go}
};

/** Used for any text the hello did not carry. */
const DEFAULT_TEXTS = {
  title: 'MyPD',
  message: 'MyPD is not responding. Unsaved changes will be lost if you close it now.',
  wait: 'Wait',
  force: 'Close anyway',
};

/**
 * The hello comes from the page, so each text is checked; anything else falls back to English.
 * @param {*} sent
 * @returns {HungTexts}
 */
const hungTexts = sent => Object.keys(DEFAULT_TEXTS).reduce((texts, key) => ({
  ...texts,
  [key]: sent && typeof sent[key] === 'string' && sent[key] ? sent[key] : DEFAULT_TEXTS[key],
}), {});

/**
 * @param {GatePorts} ports
 */
const createCloseGate = (ports) => {
  /** @type {GateState} */
  let state = { phase: 'unloaded' };
  /** @type {HungTexts} */
  let texts = DEFAULT_TEXTS;
  let nextId = 1;
  let aliveTimer = null;

  const stopTimer = () => {
    if (aliveTimer !== null) {
      ports.clearTimer(aliveTimer);
      aliveTimer = null;
    }
  };

  /** The renderer can't answer: let the user wait or leave. */
  const offerForce = () => {
    if (state.phase !== 'asking' || state.native) return;
    const { query } = state;
    state = { ...state, native: true };
    ports.askNative(texts).catch(() => 'wait').then((choice) => {
      // answered, reloaded or closed while the box was up: its result no longer matters
      if (state.phase !== 'asking' || state.query !== query) return;
      state = { ...state, native: false };
      if (choice === 'force') release(state.intent, true);
      else ping();
    });
  };

  /** @param {number} id  the message the renderer must acknowledge */
  const watch = (id) => {
    stopTimer();
    aliveTimer = ports.setTimer(() => {
      aliveTimer = null;
      if (state.phase === 'asking' && state.probe === id && !state.alive) offerForce();
    }, ALIVE_WITHIN_MS);
  };

  /** Asks the renderer whether it is alive and waits for the acknowledgement. */
  const ping = () => {
    if (state.phase !== 'asking') return;
    const id = nextId++;
    state = { ...state, probe: id, alive: false };
    ports.send(CHANNELS.ping, { id, intent: state.intent });
    watch(id);
  };

  /**
   * @param {Intent} intent
   * @param {boolean} [force]  skip the page (beforeunload) because it can't take part
   */
  const release = (intent, force) => {
    stopTimer();
    state = { phase: 'released', intent };
    if (force) ports.destroyWindow();
    if (intent === 'quit') ports.quitApp();
    else if (!force) ports.closeWindow();
  };

  /**
   * The single entry for both events. `true` means "let this one through".
   * @param {Intent} intent
   * @returns {boolean}
   */
  const request = (intent) => {
    switch (state.phase) {
      case 'idle': {
        // a question asked because of Dock > Quit or a logout must be seen to be answered
        ports.focusWindow();
        const id = nextId++;
        state = { phase: 'asking', query: id, probe: id, intent, alive: false, native: false };
        ports.send(CHANNELS.query, { id, intent });
        watch(id);
        return false;
      }
      case 'asking':
        // never a second question; a quit upgrades a close, a close never downgrades a quit
        if (intent === 'quit') state = { ...state, intent };
        ports.focusWindow();
        if (!state.native) ping();
        return false;
      default:
        return true;
    }
  };

  return {
    onWindowClose: (event) => {
      if (!request('close')) event.preventDefault();
    },
    onBeforeQuit: (event) => {
      // Preventing here keeps Electron from closing windows, so a quit is never seen as a close
      // and "stay" has nothing to undo.
      if (!request('quit')) event.preventDefault();
    },
    onHello: (sent) => {
      texts = hungTexts(sent);
      if (state.phase === 'unloaded') state = { phase: 'idle' };
    },
    onAlive: (id) => {
      if (state.phase === 'asking' && (id === state.query || id === state.probe)) {
        state = { ...state, alive: true };
        stopTimer();
      }
    },
    onAnswer: (id, go) => {
      if (state.phase !== 'asking' || id !== state.query) return;
      if (go) {
        release(state.intent);
      } else {
        stopTimer();
        state = { phase: 'idle' };
      }
    },
    onUnresponsive: () => {
      if (state.phase === 'asking') offerForce();
    },
    onNavigated: () => {
      // A reload drops the old page and any question it showed.
      stopTimer();
      if (state.phase !== 'released') state = { phase: 'unloaded' };
    },
    onGone: () => {
      stopTimer();
      // The asker died with its question: finish what the user started.
      if (state.phase === 'asking') release(state.intent, true);
      else state = { phase: 'gone' };
    },
    onSessionEnd: () => {
      // Windows shutdown can't be held in Electron 13. Stop intercepting, so whatever close
      // Windows still delivers runs beforeunload and flushes the SQL drafts.
      stopTimer();
      state = { phase: 'released', intent: 'quit' };
    },
    dispose: () => {
      stopTimer();
      state = { phase: 'gone' };
    },
    state: () => state,
  };
};

module.exports = { createCloseGate, CHANNELS, ALIVE_WITHIN_MS, DEFAULT_TEXTS };
