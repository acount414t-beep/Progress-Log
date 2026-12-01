const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('progressLogsDesktop', {
  isDesktop: true,
  saveFile: (defaultName, bytes, filters) => ipcRenderer.invoke('file:save', { defaultName, bytes, filters }),
  showInFolder: (filePath) => ipcRenderer.invoke('file:show', filePath),
  readColumnLog: () => ipcRenderer.invoke('legacy:column-log'),
  chooseBackupFolder: () => ipcRenderer.invoke('backup:choose-folder'),
  writeAutoBackup: (folder, name, bytes) => ipcRenderer.invoke('backup:write-auto', { folder, name, bytes }),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  isFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  onFullscreen: (cb) => {
    ipcRenderer.on('window:fullscreen', (_event, value) => cb(!!value));
  },
});
