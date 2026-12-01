// Progress Logs — Windows shell.
// All job data lives in the app's own database (IndexedDB inside the user-data
// folder). This process only opens the window, saves exported files through a
// Save dialog, and can read an old Column Log data file so it can be imported.
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

app.commandLine.appendSwitch('disable-gpu-sandbox');

function distDir() {
  return path.join(__dirname, '..', 'dist');
}

ipcMain.handle('file:save', async (_event, { defaultName, bytes, filters }) => {
  const result = await dialog.showSaveDialog({
    defaultPath: defaultName,
    filters: filters && filters.length ? filters : [{ name: 'All files', extensions: ['*'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  // bytes arrives as a Uint8Array (structured clone), so large files never pass through base64.
  fs.writeFileSync(result.filePath, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return { canceled: false, filePath: result.filePath };
});

// Automatic daily backups (Windows): choose a folder once, then the app writes
// progress-logs-auto-YYYY-MM-DD.zip there and keeps only the newest 10.
const AUTO_KEEP = 10;
ipcMain.handle('backup:choose-folder', async () => {
  const result = await dialog.showOpenDialog({ title: 'Folder for automatic backups', properties: ['openDirectory', 'createDirectory'] });
  return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
});
ipcMain.handle('backup:write-auto', (_event, { folder, name, bytes }) => {
  if (!folder || !/^progress-logs-auto-[\w.-]+\.zip$/.test(name)) throw new Error('Bad backup name');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, name);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  fs.renameSync(tmp, file);
  const old = fs.readdirSync(folder)
    .filter((f) => /^progress-logs-auto-.*\.zip$/.test(f))
    .map((f) => ({ f, t: fs.statSync(path.join(folder, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(AUTO_KEEP);
  old.forEach(({ f }) => { try { fs.unlinkSync(path.join(folder, f)); } catch { /* in use */ } });
  return file;
});

ipcMain.handle('file:show', (_event, filePath) => {
  if (filePath) shell.showItemInFolder(filePath);
});

// Column Log (the previous app) kept everything in one JSON file in its own
// user-data folder. Read it (never write) so a job can be brought across.
ipcMain.handle('legacy:column-log', () => {
  const appData = app.getPath('appData');
  const candidates = ['column-log', 'Column Log'].map((dir) => path.join(appData, dir, 'column-log.json'));
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        return { found: true, path: file, text: fs.readFileSync(file, 'utf8') };
      }
    } catch (e) {
      return { found: false, error: String((e && e.message) || e) };
    }
  }
  return { found: false };
});

function sendFullscreen(win) {
  if (win && !win.isDestroyed()) win.webContents.send('window:fullscreen', win.isFullScreen());
}

function createWindow() {
  const win = new BrowserWindow({
    width: 560,
    height: 920,
    minWidth: 400,
    minHeight: 640,
    backgroundColor: '#EDEAE2',
    autoHideMenuBar: true,
    title: 'Progress Logs',
    icon: path.join(distDir(), 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Camera for note photos; nothing else.
  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media');
  });
  win.webContents.session.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  // Links (e.g. map attribution) open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      event.preventDefault();
      win.setFullScreen(false);
    }
  });
  win.on('enter-full-screen', () => sendFullscreen(win));
  win.on('leave-full-screen', () => sendFullscreen(win));

  win.loadFile(path.join(distDir(), 'index.html'));
}

ipcMain.handle('window:toggle-fullscreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  const next = !win.isFullScreen();
  win.setFullScreen(next);
  return next;
});
ipcMain.handle('window:is-fullscreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return !!(win && win.isFullScreen());
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
