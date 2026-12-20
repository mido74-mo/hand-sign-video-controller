import { app, BrowserWindow, ipcMain, dialog, protocol } from 'electron';
import path from 'path';
import fs from 'fs';
import { Readable } from 'stream';

// Serve local video files to the renderer over a custom protocol. A bare
// filesystem path assigned to <video src> resolves against the page origin
// (the Vite dev server in development) and fails. The handler streams the
// file with HTTP Range support, which the media pipeline requires for
// seeking; net.fetch(file://) mishandles Range requests and produced
// "Format error" / ERR_FILE_NOT_FOUND in testing.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.wmv': 'video/x-ms-wmv',
};

type ParsedRange = { start: number; end: number } | 'invalid' | null;

/**
 * Parse a single-range `Range` header. Multi-range and syntactically
 * malformed headers are ignored (null → full 200 response); ranges that are
 * well-formed but unsatisfiable return 'invalid' (→ 416).
 */
export function parseRangeHeader(header: string, total: number): ParsedRange {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return null;

  if (!startStr) {
    // Suffix range: last N bytes.
    const suffix = parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0 || total <= 0) return 'invalid';
    return { start: Math.max(0, total - suffix), end: total - 1 };
  }

  const start = parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0 || start >= total) return 'invalid';
  let end = endStr ? parseInt(endStr, 10) : total - 1;
  if (!Number.isFinite(end) || end < start) return 'invalid';
  end = Math.min(end, total - 1);
  return { start, end };
}

export function handleMediaRequest(request: Request): Promise<Response> {
  // Chromium parses media:///tmp/... with `tmp` as the URL host (the first
  // path segment), so pathname alone loses it. Reconstruct host + pathname.
  let parsed: URL;
  try {
    parsed = new URL(request.url);
  } catch {
    console.error(`[media] malformed URL: ${request.url}`);
    return Promise.resolve(new Response('Bad Request', { status: 400 }));
  }
  const rawPath = parsed.host ? `/${parsed.host}${parsed.pathname}` : parsed.pathname;
  let filePath: string;
  try {
    filePath = decodeURIComponent(rawPath);
  } catch {
    console.error(`[media] malformed path: ${rawPath}`);
    return Promise.resolve(new Response('Bad Request', { status: 400 }));
  }
  // media:///C:/... on Windows produces a leading slash before the drive.
  if (process.platform === 'win32' && /^\/[A-Za-z]:\//.test(filePath)) {
    filePath = filePath.slice(1);
  }
  if (process.env.VITE_DEV_SERVER_URL !== undefined) {
    console.log(`[media] ${request.method} ${filePath} range=${request.headers.get('range') ?? 'none'}`);
  }

  return new Promise((resolve) => {
    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        if (err) console.error(`[media] stat failed for ${filePath}: ${err.message}`);
        resolve(new Response('Not Found', { status: 404 }));
        return;
      }

      const total = stats.size;
      const rangeHeader = request.headers.get('range');
      const contentType =
        MIME_BY_EXT[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';

      if (total === 0) {
        const parsedRange = rangeHeader ? parseRangeHeader(rangeHeader, 0) : null;
        if (parsedRange === 'invalid') {
          resolve(
            new Response(null, {
              status: 416,
              headers: { 'Content-Range': 'bytes */0', 'Accept-Ranges': 'bytes' },
            })
          );
        } else {
          resolve(
            new Response(request.method === 'HEAD' ? null : new Uint8Array(0), {
              status: 200,
              headers: { 'Content-Type': contentType, 'Content-Length': '0', 'Accept-Ranges': 'bytes' },
            })
          );
        }
        return;
      }

      let start = 0;
      let end = total - 1;
      let status = 200;
      if (rangeHeader) {
        const parsedRange = parseRangeHeader(rangeHeader, total);
        if (parsedRange === 'invalid') {
          resolve(
            new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${total}`, 'Accept-Ranges': 'bytes' },
            })
          );
          return;
        }
        if (parsedRange) {
          status = 206;
          start = parsedRange.start;
          end = parsedRange.end;
        }
      }

      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
      };
      if (status === 206) {
        headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
      }

      if (request.method === 'HEAD') {
        resolve(new Response(null, { status, headers }));
        return;
      }

      const stream = fs.createReadStream(filePath, { start, end });
      stream.on('error', (streamErr) => {
        console.error(`[media] stream error for ${filePath}: ${streamErr.message}`);
      });
      resolve(new Response(Readable.toWeb(stream) as ReadableStream, { status, headers }));
    });
  });
}

function createWindow() {
  const isDev = process.env.VITE_DEV_SERVER_URL !== undefined;

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  if (isDev) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL!);
    win.webContents.openDevTools();
  } else {
    win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  return win;
}

app.whenReady().then(() => {
  protocol.handle('media', handleMediaRequest);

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
