// The main process with a fake Electron: which events reach the close gate, and what the
// window and the app are told to do. The gate itself is tested in close_gate.test.js.
const { EventEmitter } = require('events');

let electron;

const fakeElectron = () => {
  const windows = [];
  class BrowserWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = Object.assign(new EventEmitter(), {
        send: jest.fn(),
        session: { webRequest: { onBeforeRequest: jest.fn() } },
        openDevTools: jest.fn(),
      });
      this.close = jest.fn();
      this.destroy = jest.fn();
      this.loadURL = jest.fn();
      this.setIcon = jest.fn();
      this.show = jest.fn();
      this.focus = jest.fn();
      this.restore = jest.fn();
      this.isMinimized = () => false;
      windows.push(this);
    }
  }
  return {
    windows,
    BrowserWindow,
    app: Object.assign(new EventEmitter(), { quit: jest.fn(), show: jest.fn() }),
    ipcMain: new EventEmitter(),
    Menu: { buildFromTemplate: template => template, setApplicationMenu: jest.fn() },
    nativeImage: { createFromPath: () => ({}) },
    dialog: { showMessageBox: jest.fn(() => new Promise(() => {})) },
  };
};

const start = () => {
  jest.resetModules();
  electron = fakeElectron();
  jest.doMock('electron', () => electron);
  jest.doMock('@electron/remote/main', () => ({ initialize: () => {} }));
  // eslint-disable-next-line global-require
  require('../src/main');
  electron.app.emit('ready');
  return electron.windows[0];
};

const asked = () => ({ prevented: false, preventDefault() { this.prevented = true; } });
const from = win => ({ sender: win.webContents });
const hello = win => electron.ipcMain.emit('close-gate:hello', from(win), { texts: {} });
const lastSent = win => win.webContents.send.mock.calls[win.webContents.send.mock.calls.length - 1];
const closeOf = (win) => {
  const event = asked();
  win.emit('close', event);
  return event.prevented;
};
const quit = () => {
  const event = asked();
  electron.app.emit('before-quit', event);
  return event.prevented;
};

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('the main window and the close gate', () => {
  test('a page that has not said hello holds nothing: the window closes and the app quits at once', () => {
    const win = start();
    expect(closeOf(win)).toBe(false);
    expect(quit()).toBe(false);
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  test('a close is held and the page is asked; "go" closes the window, and that close passes', () => {
    const win = start();
    hello(win);
    expect(closeOf(win)).toBe(true);
    const [channel, { id, intent }] = lastSent(win);
    expect([channel, intent]).toEqual(['close-gate:query', 'close']);
    electron.ipcMain.emit('close-gate:answer', from(win), { id, go: true });
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(electron.app.quit).not.toHaveBeenCalled();
    expect(closeOf(win)).toBe(false);
  });

  test('a quit is held before any window closes; "go" quits the app, and that quit passes', () => {
    const win = start();
    hello(win);
    expect(quit()).toBe(true);
    const [channel, { id, intent }] = lastSent(win);
    expect([channel, intent]).toEqual(['close-gate:query', 'quit']);
    electron.ipcMain.emit('close-gate:answer', from(win), { id, go: true });
    expect(electron.app.quit).toHaveBeenCalledTimes(1);
    expect(win.close).not.toHaveBeenCalled();
    expect(quit()).toBe(false);
    expect(closeOf(win)).toBe(false);
  });

  test('"stay" leaves everything open, and the next request asks again', () => {
    const win = start();
    hello(win);
    quit();
    electron.ipcMain.emit('close-gate:answer', from(win), { id: lastSent(win)[1].id, go: false });
    expect(electron.app.quit).not.toHaveBeenCalled();
    expect(win.close).not.toHaveBeenCalled();
    expect(quit()).toBe(true);
    expect(lastSent(win)[0]).toBe('close-gate:query');
  });

  test('only the main window is heard: an answer from another window changes nothing', () => {
    const win = start();
    hello(win);
    closeOf(win);
    const { id } = lastSent(win)[1];
    electron.ipcMain.emit('close-gate:answer', { sender: new EventEmitter() }, { id, go: true });
    expect(win.close).not.toHaveBeenCalled();
    electron.ipcMain.emit('close-gate:answer', from(win), { id, go: 'yes' });
    expect(win.close).not.toHaveBeenCalled();
  });

  test('a hello from another window does not arm the gate', () => {
    const win = start();
    electron.ipcMain.emit('close-gate:hello', { sender: new EventEmitter() }, { texts: {} });
    expect(closeOf(win)).toBe(false);
  });

  test('a page that does not acknowledge gets the native box; "force" destroys the window and quits', async () => {
    const win = start();
    let choose;
    electron.dialog.showMessageBox.mockImplementation(() => new Promise((resolve) => { choose = resolve; }));
    hello(win);
    quit();
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();
    jest.advanceTimersByTime(3000);
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1);
    choose({ response: 1 });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(win.destroy).toHaveBeenCalledTimes(1);
    expect(electron.app.quit).toHaveBeenCalledTimes(1);
  });

  test('a page that acknowledges is given all the time the user needs', () => {
    const win = start();
    hello(win);
    closeOf(win);
    electron.ipcMain.emit('close-gate:alive', from(win), { id: lastSent(win)[1].id });
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();
  });

  test('a hang reported by Electron while asking brings the native box', () => {
    const win = start();
    hello(win);
    closeOf(win);
    electron.ipcMain.emit('close-gate:alive', from(win), { id: lastSent(win)[1].id });
    win.webContents.emit('unresponsive');
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1);
  });

  test('a reload, a dead page and a Windows session end stop the holding', () => {
    let win = start();
    hello(win);
    win.webContents.emit('did-navigate');
    expect(closeOf(win)).toBe(false);

    win = start();
    hello(win);
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(closeOf(win)).toBe(false);
    expect(quit()).toBe(false);

    win = start();
    hello(win);
    win.emit('session-end');
    expect(closeOf(win)).toBe(false);
  });

  test('with the window gone the app quits unasked, and a window made again on macOS has a gate of its own', () => {
    const first = start();
    hello(first);
    first.emit('closed');
    expect(quit()).toBe(false);
    electron.app.emit('activate');
    const second = electron.windows[1];
    expect(second).toBeDefined();
    // the page of the old window is not the one that is asked or heard any more
    hello(first);
    expect(closeOf(second)).toBe(false);
    hello(second);
    expect(closeOf(second)).toBe(true);
    expect(lastSent(second)[0]).toBe('close-gate:query');
    expect(first.webContents.send).not.toHaveBeenCalled();
  });
});
