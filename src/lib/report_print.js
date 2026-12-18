// Prints a page of HTML to a PDF in a window that is never shown. Only for the desktop app.
export const printHtmlToPdf = async (html) => {
  // eslint-disable-next-line global-require
  const { BrowserWindow, app } = require('@electron/remote');
  // eslint-disable-next-line global-require
  const fs = require('fs');
  // eslint-disable-next-line global-require
  const path = require('path');
  // A cover with pictures is too long for an address, so the page goes through a file.
  const file = path.join(app.getPath('temp'), `mypd-report-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(file, html);
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  try {
    await win.loadFile(file);
    return await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  } finally {
    win.destroy();
    fs.unlinkSync(file);
  }
};

// Shows a PDF page by page, in a window of its own with the browser's viewer: the window
// the app runs in has none. The file it is read from goes when the window is closed.
export const showPdf = (bytes, name) => {
  // eslint-disable-next-line global-require
  const { BrowserWindow, app, getCurrentWindow } = require('@electron/remote');
  // eslint-disable-next-line global-require
  const fs = require('fs');
  // eslint-disable-next-line global-require
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'mypd-report-'));
  const file = path.join(dir, `${String(name).replace(/[\\/:*?"<>|]/g, '_') || 'report'}.pdf`);
  fs.writeFileSync(file, Buffer.from(bytes));
  const win = new BrowserWindow({
    parent: getCurrentWindow(),
    width: 1100,
    height: 820,
    title: name,
    autoHideMenuBar: true,
    webPreferences: { plugins: true },
  });
  win.setMenuBarVisibility(false);
  win.on('closed', () => {
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
  });
  return win.loadFile(file);
};
