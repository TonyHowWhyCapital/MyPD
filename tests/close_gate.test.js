const { createCloseGate, ALIVE_WITHIN_MS, CHANNELS } = require('../src/close_gate');

const TEXTS = {
  title: '標題', message: '沒有回應', wait: '等待', force: '強制關閉',
};

const event = () => ({
  prevented: false,
  preventDefault() { this.prevented = true; },
});

// Every call the gate makes to the world, in order, plus a native box the test settles by hand.
const setup = ({ hello = true } = {}) => {
  const calls = [];
  const natives = [];
  const ports = {
    send: (channel, payload) => calls.push(['send', channel, payload]),
    closeWindow: () => calls.push(['closeWindow']),
    quitApp: () => calls.push(['quitApp']),
    destroyWindow: () => calls.push(['destroyWindow']),
    focusWindow: () => calls.push(['focusWindow']),
    askNative: (texts) => new Promise((resolve) => {
      calls.push(['askNative', texts]);
      natives.push(resolve);
    }),
    setTimer: setTimeout,
    clearTimer: clearTimeout,
  };
  const gate = createCloseGate(ports);
  if (hello) gate.onHello(TEXTS);
  const named = name => calls.filter(c => c[0] === name);
  const sent = channel => calls.filter(c => c[0] === 'send' && c[1] === channel).map(c => c[2]);
  const close = () => { const e = event(); gate.onWindowClose(e); return e.prevented; };
  const quit = () => { const e = event(); gate.onBeforeQuit(e); return e.prevented; };
  const settleNative = async (choice) => { natives.shift()(choice); await Promise.resolve(); await Promise.resolve(); };
  return {
    gate, calls, named, sent, close, quit, settleNative,
  };
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('before the page has said hello', () => {
  test('a close and a quit pass at once', () => {
    const t = setup({ hello: false });
    expect(t.close()).toBe(false);
    expect(t.quit()).toBe(false);
    expect(t.calls).toEqual([]);
  });

  test('a reload takes the gate back to that state, and the old question with it', () => {
    const t = setup();
    t.close();
    t.gate.onNavigated();
    expect(t.close()).toBe(false);
    expect(t.gate.state().phase).toBe('unloaded');
    jest.advanceTimersByTime(ALIVE_WITHIN_MS * 2);
    expect(t.named('askNative')).toEqual([]);
  });

  test('a hello after the reload opens the gate again', () => {
    const t = setup();
    t.gate.onNavigated();
    t.gate.onHello(TEXTS);
    expect(t.close()).toBe(true);
  });
});

describe('a request when the page is loaded', () => {
  test('a close is held, the window is brought forward, and one query with intent close goes out', () => {
    const t = setup();
    expect(t.close()).toBe(true);
    expect(t.named('focusWindow')).toHaveLength(1);
    expect(t.sent(CHANNELS.query)).toEqual([{ id: expect.any(Number), intent: 'close' }]);
    expect(t.sent(CHANNELS.ping)).toEqual([]);
  });

  test('a quit (before-quit) is held with one query with intent quit', () => {
    const t = setup();
    expect(t.quit()).toBe(true);
    expect(t.sent(CHANNELS.query)).toEqual([{ id: expect.any(Number), intent: 'quit' }]);
  });
});

describe('the answer', () => {
  test('go on a close closes the window once, and the close that follows passes', () => {
    const t = setup();
    t.close();
    const [{ id }] = t.sent(CHANNELS.query);
    t.gate.onAnswer(id, true);
    expect(t.named('closeWindow')).toHaveLength(1);
    expect(t.named('quitApp')).toHaveLength(0);
    expect(t.close()).toBe(false);
    expect(t.sent(CHANNELS.query)).toHaveLength(1);
  });

  test('go on a quit quits the app once, and the before-quit and close that follow pass', () => {
    const t = setup();
    t.quit();
    const [{ id }] = t.sent(CHANNELS.query);
    t.gate.onAnswer(id, true);
    expect(t.named('quitApp')).toHaveLength(1);
    expect(t.named('closeWindow')).toHaveLength(0);
    expect(t.quit()).toBe(false);
    expect(t.close()).toBe(false);
    expect(t.sent(CHANNELS.query)).toHaveLength(1);
  });

  test('stay leaves nothing closed, and the next request asks again', () => {
    const t = setup();
    t.quit();
    const [{ id }] = t.sent(CHANNELS.query);
    t.gate.onAnswer(id, false);
    expect(t.named('quitApp')).toHaveLength(0);
    expect(t.named('closeWindow')).toHaveLength(0);
    expect(t.quit()).toBe(true);
    const queries = t.sent(CHANNELS.query);
    expect(queries).toHaveLength(2);
    expect(queries[1].id).not.toBe(id);
  });

  test('an answer to an earlier query is ignored', () => {
    const t = setup();
    t.close();
    const [{ id: first }] = t.sent(CHANNELS.query);
    t.gate.onAnswer(first, false);
    t.close();
    t.gate.onAnswer(first, true);
    expect(t.named('closeWindow')).toHaveLength(0);
    expect(t.gate.state().phase).toBe('asking');
  });

  test('an answer when nobody asked is ignored', () => {
    const t = setup();
    t.gate.onAnswer(1, true);
    expect(t.calls).toEqual([]);
    expect(t.gate.state().phase).toBe('idle');
  });

  test('a second answer to the same query does nothing more', () => {
    const t = setup();
    t.close();
    const [{ id }] = t.sent(CHANNELS.query);
    t.gate.onAnswer(id, true);
    t.gate.onAnswer(id, true);
    expect(t.named('closeWindow')).toHaveLength(1);
  });
});

describe('a second request while the question is open', () => {
  test('sends no second query, but pings and brings the window forward', () => {
    const t = setup();
    t.close();
    expect(t.quit()).toBe(true);
    expect(t.sent(CHANNELS.query)).toHaveLength(1);
    expect(t.sent(CHANNELS.ping)).toHaveLength(1);
    expect(t.named('focusWindow')).toHaveLength(2);
  });

  test('a quit upgrades a close: the answer quits the app', () => {
    const t = setup();
    t.close();
    t.quit();
    t.gate.onAnswer(t.sent(CHANNELS.query)[0].id, true);
    expect(t.named('quitApp')).toHaveLength(1);
    expect(t.named('closeWindow')).toHaveLength(0);
  });

  test('a close never downgrades a quit', () => {
    const t = setup();
    t.quit();
    t.close();
    t.gate.onAnswer(t.sent(CHANNELS.query)[0].id, true);
    expect(t.named('quitApp')).toHaveLength(1);
    expect(t.named('closeWindow')).toHaveLength(0);
  });

  test('the ping carries the intent that now holds', () => {
    const t = setup();
    t.close();
    t.quit();
    expect(t.sent(CHANNELS.ping)[0].intent).toBe('quit');
  });
});

describe('a page that cannot answer', () => {
  test('no acknowledgement of the query within ALIVE_WITHIN_MS opens the native box once, with the texts of the hello', () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS - 1);
    expect(t.named('askNative')).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(t.named('askNative')).toEqual([['askNative', TEXTS]]);
    jest.advanceTimersByTime(ALIVE_WITHIN_MS * 5);
    expect(t.named('askNative')).toHaveLength(1);
  });

  test('a missing or malformed hello text falls back to English, text by text', () => {
    const t = setup({ hello: false });
    t.gate.onHello({ title: 42, message: 'Mein Text', wait: '', force: undefined });
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    const [, texts] = t.named('askNative')[0];
    expect(texts).toEqual({
      title: 'MyPD', message: 'Mein Text', wait: 'Wait', force: 'Close anyway',
    });
  });

  test('a live page that thinks for minutes is never offered the native box', () => {
    const t = setup();
    t.close();
    t.gate.onAlive(t.sent(CHANNELS.query)[0].id);
    jest.advanceTimersByTime(10 * 60 * 1000);
    expect(t.named('askNative')).toHaveLength(0);
    expect(t.gate.state().phase).toBe('asking');
  });

  test('an acknowledgement from a message that was never sent changes nothing', () => {
    const t = setup();
    t.close();
    t.gate.onAlive(999);
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    expect(t.named('askNative')).toHaveLength(1);
  });

  test('alive in time, then a hang: a second request pings, and no answer to the ping opens the box', () => {
    const t = setup();
    t.close();
    t.gate.onAlive(t.sent(CHANNELS.query)[0].id);
    jest.advanceTimersByTime(60 * 1000);
    t.quit();
    expect(t.named('askNative')).toHaveLength(0);
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    expect(t.named('askNative')).toHaveLength(1);
  });

  test('alive in time, then a ping that is acknowledged: no box', () => {
    const t = setup();
    t.close();
    t.gate.onAlive(t.sent(CHANNELS.query)[0].id);
    t.quit();
    t.gate.onAlive(t.sent(CHANNELS.ping)[0].id);
    jest.advanceTimersByTime(ALIVE_WITHIN_MS * 3);
    expect(t.named('askNative')).toHaveLength(0);
  });

  test('the page being reported unresponsive while asking opens the box at once, once', () => {
    const t = setup();
    t.close();
    t.gate.onAlive(t.sent(CHANNELS.query)[0].id);
    t.gate.onUnresponsive();
    t.gate.onUnresponsive();
    expect(t.named('askNative')).toHaveLength(1);
  });

  test('unresponsive while nobody asks does nothing', () => {
    const t = setup();
    t.gate.onUnresponsive();
    expect(t.named('askNative')).toHaveLength(0);
  });

  test('a request while the box is up sends no ping and opens no second box', () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    t.quit();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    expect(t.sent(CHANNELS.ping)).toHaveLength(0);
    expect(t.named('askNative')).toHaveLength(1);
  });

  test('wait pings again, and a page that is still silent gets the box again', async () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    await t.settleNative('wait');
    expect(t.sent(CHANNELS.ping)).toHaveLength(1);
    expect(t.named('destroyWindow')).toHaveLength(0);
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    expect(t.named('askNative')).toHaveLength(2);
  });

  test('force on a close destroys the window and does not quit', async () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    await t.settleNative('force');
    expect(t.named('destroyWindow')).toHaveLength(1);
    expect(t.named('quitApp')).toHaveLength(0);
    expect(t.named('closeWindow')).toHaveLength(0);
    expect(t.quit()).toBe(false);
  });

  test('force on a quit destroys the window, then quits', async () => {
    const t = setup();
    t.quit();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    await t.settleNative('force');
    expect(t.calls.filter(c => ['destroyWindow', 'quitApp'].includes(c[0])).map(c => c[0]))
      .toEqual(['destroyWindow', 'quitApp']);
  });

  test('a box that fails to show counts as wait', async () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    await t.settleNative(Promise.reject(new Error('no window')));
    await Promise.resolve();
    expect(t.named('destroyWindow')).toHaveLength(0);
    expect(t.gate.state().phase).toBe('asking');
  });

  test('an answer that arrives while the box is up is applied, and the late result of the box is ignored', async () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    t.gate.onAnswer(t.sent(CHANNELS.query)[0].id, true);
    expect(t.named('closeWindow')).toHaveLength(1);
    await t.settleNative('force');
    expect(t.named('destroyWindow')).toHaveLength(0);
    expect(t.gate.state().phase).toBe('released');
  });

  test('the late result of a box from an earlier question does not touch a new question', async () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    t.gate.onAnswer(t.sent(CHANNELS.query)[0].id, false);
    t.close();
    await t.settleNative('force');
    expect(t.named('destroyWindow')).toHaveLength(0);
    expect(t.gate.state()).toMatchObject({ phase: 'asking', native: false });
  });
});

describe('the page is gone', () => {
  test('a crash while idle: later requests pass', () => {
    const t = setup();
    t.gate.onGone();
    expect(t.close()).toBe(false);
    expect(t.quit()).toBe(false);
    expect(t.calls).toEqual([]);
  });

  test('a crash while asking: the close the user asked for goes on, by force', () => {
    const t = setup();
    t.quit();
    t.gate.onGone();
    expect(t.calls.filter(c => ['destroyWindow', 'quitApp'].includes(c[0])).map(c => c[0]))
      .toEqual(['destroyWindow', 'quitApp']);
    jest.advanceTimersByTime(ALIVE_WITHIN_MS * 2);
    expect(t.named('askNative')).toHaveLength(0);
  });

  test('a crash while asking about a close destroys the window without quitting', () => {
    const t = setup();
    t.close();
    t.gate.onGone();
    expect(t.named('destroyWindow')).toHaveLength(1);
    expect(t.named('quitApp')).toHaveLength(0);
  });

  test('a reload after a crash, and a new hello, make the gate ask again', () => {
    const t = setup();
    t.gate.onGone();
    t.gate.onNavigated();
    t.gate.onHello(TEXTS);
    expect(t.close()).toBe(true);
  });
});

describe('a navigation while asking', () => {
  test('goes back to unloaded, and the answer of the old page is ignored', () => {
    const t = setup();
    t.close();
    const [{ id }] = t.sent(CHANNELS.query);
    t.gate.onNavigated();
    t.gate.onAnswer(id, true);
    expect(t.named('closeWindow')).toHaveLength(0);
    expect(t.gate.state().phase).toBe('unloaded');
  });

  test('does not undo a release', () => {
    const t = setup();
    t.close();
    t.gate.onAnswer(t.sent(CHANNELS.query)[0].id, true);
    t.gate.onNavigated();
    expect(t.close()).toBe(false);
  });
});

describe('the end of a Windows session', () => {
  test('releases the gate: every request passes', () => {
    const t = setup();
    t.gate.onSessionEnd();
    expect(t.close()).toBe(false);
    expect(t.quit()).toBe(false);
    expect(t.sent(CHANNELS.query)).toEqual([]);
  });

  test('while asking, it also stops the timer', () => {
    const t = setup();
    t.close();
    t.gate.onSessionEnd();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS * 2);
    expect(t.named('askNative')).toHaveLength(0);
  });
});

describe('after the window is gone', () => {
  test('dispose stops the timer and later events do nothing', async () => {
    const t = setup();
    t.close();
    t.gate.dispose();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS * 2);
    expect(t.named('askNative')).toHaveLength(0);
    t.gate.onUnresponsive();
    t.gate.onAnswer(t.sent(CHANNELS.query)[0].id, true);
    expect(t.named('closeWindow')).toHaveLength(0);
  });

  test('a box that is still up when the window goes cannot destroy a window that is gone', async () => {
    const t = setup();
    t.close();
    jest.advanceTimersByTime(ALIVE_WITHIN_MS);
    t.gate.dispose();
    await t.settleNative('force');
    expect(t.named('destroyWindow')).toHaveLength(0);
  });
});

describe('the file itself', () => {
  const fs = require('fs'); // eslint-disable-line global-require
  const path = require('path'); // eslint-disable-line global-require

  test('does not require Electron, so node can drive it', () => {
    const text = fs.readFileSync(path.join(__dirname, '../src/close_gate.js'), 'utf8');
    expect(text).not.toMatch(/require\(['"]electron['"]\)/);
  });

  test('uses the same channel names as the page, which cannot require this file in a packaged build', () => {
    const page = fs.readFileSync(path.join(__dirname, '../src/lib/close_guard.js'), 'utf8');
    const block = page.slice(page.indexOf('const CH = {'), page.indexOf('};', page.indexOf('const CH = {')));
    const pageChannels = [...block.matchAll(/(\w+): '([^']+)'/g)].reduce((all, [, key, name]) => ({ ...all, [key]: name }), {});
    expect(pageChannels).toEqual(CHANNELS);
  });

  test('is copied beside main.js by the production build', () => {
    const config = fs.readFileSync(path.join(__dirname, '../config/webpack.pro.config.js'), 'utf8');
    expect(config).toMatch(/src\/close_gate\.js/);
  });
});
