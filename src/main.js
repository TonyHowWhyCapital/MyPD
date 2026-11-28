/* eslint-disable */
const {app, BrowserWindow, Menu, nativeImage, ipcMain, dialog} = require('electron');
const fs = require('fs');
const path = require('path');
const url = require('url');
// resolves from src/ (npm start, npm run electron) and from app/build/ (the build copies it)
const { createCloseGate, CHANNELS } = require('./close_gate');
require('@electron/remote/main').initialize();

// 保持一个对于 window 对象的全局引用，如果你不这样做，
// 当 JavaScript 对象被垃圾回收， window 会被自动地关闭
let win;
// The gate of `win`; null whenever `win` is.
let gate = null;

function createWindow() {
  // 创建浏览器窗口。
  win = new BrowserWindow({
    width: 1220,
    height: 600,
    minWidth: 300,
    minHeight: 100,
    frame: false,
    resizable: false,
    show: false,
    //titleBarStyle: 'customButtonsOnHover',
    backgroundColor: 'transparent',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true,
    }
  });

  const ownWin = win;
  const ownGate = createCloseGate({
    send: (channel, payload) => ownWin.webContents.send(channel, payload),
    closeWindow: () => ownWin.close(),
    quitApp: () => app.quit(),
    destroyWindow: () => ownWin.destroy(),
    focusWindow: () => {
      if (ownWin.isMinimized()) ownWin.restore();
      if (process.platform === 'darwin') app.show();
      ownWin.show();
      ownWin.focus();
    },
    askNative: (t) => dialog.showMessageBox(ownWin, {
      type: 'warning', title: t.title, message: t.message,
      buttons: [t.wait, t.force], defaultId: 0, cancelId: 0, noLink: true,
    }).then(({response}) => (response === 1 ? 'force' : 'wait')),
    setTimer: setTimeout,
    clearTimer: clearTimeout,
  });
  gate = ownGate;
  win.on('close', (e) => ownGate.onWindowClose(e));
  win.on('session-end', () => ownGate.onSessionEnd());
  win.webContents.on('did-navigate', () => ownGate.onNavigated());
  win.webContents.on('unresponsive', () => ownGate.onUnresponsive());
  win.webContents.on('render-process-gone', () => ownGate.onGone());

  // 本应用完全离线运行：页面只允许读取本地资源，其余网络请求一律拦截
  const allowedUrl = (requestUrl) => {
    if (/^(file|devtools|data|blob|chrome|chrome-extension):/i.test(requestUrl)) {
      return true;
    }
    if (process.env.CHINER_NODE_ENV === 'development') {
      const devProfile = require('../profile');
      return new RegExp(`^(http|ws)://${devProfile.host}:${devProfile.port}/`).test(requestUrl);
    }
    return false;
  };
  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({cancel: !allowedUrl(details.url)});
  });

  // 然后加载应用的 index.html。
  if (process.env.CHINER_NODE_ENV === 'development') {
    var profile = require('../profile');
    win.loadURL(`http://${profile.host}:${profile.port}/index.html`);
    // 打开开发者工具。
    win.setIcon(
        nativeImage.createFromPath(
            path.join(__dirname, "../public/256x256.png")
        )
    );
    win.webContents.openDevTools();
  } else {
    //win.webContents.openDevTools();
    win.loadURL(url.format({
      pathname: path.join(__dirname, 'index.html'),
      protocol: 'file:',
      slashes: true,
    }));
    win.setIcon(
        nativeImage.createFromPath(
            path.join(__dirname, "256x256.png")
        )
    );
  }
  win.on('ready-to-show', function () {
    win.show();
  });
  // Cmd (macOS) or Ctrl with + - 0 changes the size of the whole interface. Read from the
  // key itself, so it also works where there is no menu and for + typed without Shift.
  win.webContents.on('before-input-event', (event, input) => {
    const held = process.platform === 'darwin' ? input.meta : input.control;
    const step = {'=': 0.5, '+': 0.5, '-': -0.5, '_': -0.5, '0': 0}[input.key];
    if (input.type !== 'keyDown' || !held || input.alt || step === undefined) {
      return;
    }
    const level = win.webContents.getZoomLevel() + step;
    win.webContents.setZoomLevel(step === 0 ? 0 : Math.max(-3, Math.min(4, level)));
    event.preventDefault();
  });
  let dataCache = {};
  const sendMessage = (reason) => {
    if (dataCache.data && dataCache.info) {
      const dir = path.dirname(dataCache.info);
      const time = new Date(+ new Date() + 8 * 3600 * 1000 ).toJSON()
        .substr(0,19).replace("T","")
        .replaceAll('-', '')
        .replaceAll(':', '');
      fs.writeFile(path.join(dir, `/${dataCache.data.name}-backup-${time}.chnr.json`), JSON.stringify(dataCache.data, null, 2), () => {
        /*dialog.showMessageBox({message: `检测到系统异常，已为您自动备份项目,异常原因:${reason}`, title: '系统异常' }).then(() => {
          app.quit();
        });*/
      });
    }
  }
  ipcMain.on('data', (e, args ) => {
    try {
      const argData = JSON.parse(args);
      if (argData.next && argData.next.core) {
        dataCache = argData.next.core;
      } else if (argData.pre && argData.pre.core) {
        dataCache = argData.pre.core;
      }
    } catch (e) {

    }
  });
  // 监听进程崩溃 或者网页无响应时
  win.webContents.on('render-process-gone', (event, details ) => {
    sendMessage(details.reason);
  });
  win.webContents.on('unresponsive', () => {
    sendMessage('unresponsive');
  });

  // 当 window 被关闭，这个事件会被触发。
  win.on('closed', () => {
    // 取消引用 window 对象，如果你的应用支持多窗口的话，
    // 通常会把多个 window 对象存放在一个数组里面，
    // 与此同时，你应该删除相应的元素。
    ownGate.dispose();
    if (gate === ownGate) gate = null;
    win = null;
  });
  ipcMain.on("jarPath", (event) => {
    let jarPath = '';
    if (process.env.CHINER_NODE_ENV === 'development') {
      jarPath = path.join(__dirname, '../public/jar/pdmaner-java.jar');
    } else {
      jarPath = path.join(__dirname, '../../app.asar.unpacked/build/jar/pdmaner-java.jar')
    }
    event.returnValue = jarPath;
  });
  ipcMain.on("template", (event, {ext, name}) => {
    let template = '';
    const fileName = `${name}.${ext}`;
    if (process.env.CHINER_NODE_ENV === 'development') {
      template = path.join(__dirname, `../public/file/${fileName}`);
    } else {
      template = path.join(__dirname, `../../app.asar.unpacked/build/file/${fileName}`)
    }
    event.returnValue = template;
  });
  ipcMain.on("loadFile", (event, args) => {
    let urlPtah = '';
    if (process.env.CHINER_NODE_ENV === 'development') {
      urlPtah = `http://${profile.host}:${profile.port}/index.html?path=${args.path}`;
    } else {
      urlPtah = path.join(__dirname, `index.html?path=${args.path}`)
    }
    event.returnValue = urlPtah;
  });
  let menu;
  // 设置菜单
  if (process.platform === 'darwin') {
    const template = [
      {
        role: 'appMenu',
        submenu: [
          {role: 'about'},
          {type: 'separator'},
          {type: 'separator'},
          {role: 'hide'},
          {role: 'hideothers'},
          {role: 'unhide'},
          {type: 'separator'},
          {role: 'quit'}
        ]
      },
      {
        role: 'editMenu',
        submenu: [
          {role: 'undo'},
          {role: 'redo'},
          {type: 'separator'},
          {role: 'cut'},
          {role: 'copy'},
          {role: 'paste'},
          {role: 'pasteandmatchstyle'},
          {role: 'delete'},
          {role: 'selectall'},
          {type: 'separator'},
        ]
      },
      {
        role: 'windowMenu',
        submenu: [
          {role: 'minimize'},
          {role: 'close'},
          {role: 'zoom'},
          {role: 'front'}
        ]
      }
    ]
    menu = Menu.buildFromTemplate(template);
  } else {
    menu = null;
  }
  Menu.setApplicationMenu(menu);
}

// Electron 会在初始化后并准备
// 创建浏览器窗口时，调用这个函数。
// 部分 API 在 ready 事件触发后才能使用。
app.on('ready', createWindow);

// Registered once, not in createWindow: macOS `activate` creates the window again. A message
// from any other webContents (the read-only child window) is ignored, so that window never asks.
const fromGated = (event) => gate && win && event.sender === win.webContents;
ipcMain.on(CHANNELS.hello, (e, arg) => fromGated(e) && gate.onHello(arg && arg.texts));
ipcMain.on(CHANNELS.alive, (e, arg) => fromGated(e) && arg && gate.onAlive(arg.id));
ipcMain.on(CHANNELS.answer, (e, arg) => fromGated(e) && arg && gate.onAnswer(arg.id, arg.go === true));
// No window (macOS after Cmd+W): nothing to ask.
app.on('before-quit', (e) => gate && gate.onBeforeQuit(e));

// 当全部窗口关闭时退出。
app.on('window-all-closed', () => {
  // 在 macOS 上，除非用户用 Cmd + Q 确定地退出，
  // 否则绝大部分应用及其菜单栏会保持激活。
  if (process.platform !== 'darwin') {
  app.quit();
}
});

app.on('activate', () => {
  // 在macOS上，当单击dock图标并且没有其他窗口打开时，
  // 通常在应用程序中重新创建一个窗口。
  if (win === null) {
  createWindow();
}
});
