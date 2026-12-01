// Bridge seguro do Electron para o atualizador desktop (Linux .deb)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('EntusiastaDesktop', {
  platform: process.platform,
  downloadAndOpenDeb: (url) => ipcRenderer.invoke('download-deb', url),
  onProgress: (cb) => {
    const fn = (_e, data) => cb(data);
    ipcRenderer.on('deb-progress', fn);
    return () => ipcRenderer.removeListener('deb-progress', fn);
  }
});
