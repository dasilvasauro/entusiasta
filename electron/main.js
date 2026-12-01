// Versão desktop (Linux .deb): abre o jogo numa janela própria, sem barra de menus, com atualizador nativo.
const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');

function downloadWithRedirects(url, destPath, onProgress, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 8) return reject(new Error('Muitos redirecionamentos'));
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Entusiasta-Updater' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        return resolve(downloadWithRedirects(nextUrl, destPath, onProgress, depth + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
      let got = 0;
      const out = fs.createWriteStream(destPath);
      res.on('data', (chunk) => {
        got += chunk.length;
        if (onProgress) onProgress(total > 0 ? Math.min(99, Math.round((got / total) * 100)) : -1);
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => {
        if (onProgress) onProgress(100);
        resolve(destPath);
      }));
      out.on('error', (err) => { fs.unlink(destPath, () => {}); reject(err); });
    });
    req.on('error', reject);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 800, minHeight: 450, backgroundColor: '#050505', title: 'Entusiasta',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  win.webContents.on('before-input-event', (e, input) => { if (input.key === 'F11' && input.type === 'keyDown') win.setFullScreen(!win.isFullScreen()); });

  ipcMain.removeHandler('download-deb');
  ipcMain.handle('download-deb', async (_ev, url) => {
    const fileName = decodeURIComponent(path.basename(new URL(url).pathname)) || 'entusiasta-update.deb';
    const dest = path.join(app.getPath('downloads'), fileName);
    await downloadWithRedirects(url, dest, (pct) => {
      if (!win.isDestroyed()) win.webContents.send('deb-progress', { pct });
    });
    const openErr = await shell.openPath(dest);
    return { path: dest, opened: !openErr, openErr };
  });
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
