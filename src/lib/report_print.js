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
