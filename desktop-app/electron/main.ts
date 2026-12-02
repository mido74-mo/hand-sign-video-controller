import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'path';

function createWindow() {
  const isDev = process.env.VITE_DEV_SERVER_URL !== undefined;

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: isDev ? undefined : path.join(__dirname, 'preload.js'),
      nodeIntegration: isDev ? true : false,
      contextIsolation: isDev ? false : true,
    },
  });

  if (isDev) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL!);
    win.webContents.openDevTools();
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  return win;
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('app:get-version', () => {
  return app.getVersion();
});

ipcMain.handle('video:open-file-dialog', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Select a video file',
    filters: [
      {
        name: 'Videos',
        extensions: ['mp4', 'webm', 'ogg', 'mkv', 'avi', 'mov', 'flv', 'wmv'],
      },
      { name: 'All Files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { success: false, path: null };
  }

  return { success: true, path: result.filePaths[0] };
});

ipcMain.handle('video:open-drag-path', async (_event, pathStr: string) => {
  return { success: true, path: pathStr };
});

export {};
