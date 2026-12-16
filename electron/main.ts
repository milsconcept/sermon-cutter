/**
 * Sermon Cutter desktop app (Electron main process).
 *
 * Runs the same local API the dev server uses (projects, media, settings, YouTube import) plus the
 * built web app on a private 127.0.0.1 port, and opens it in an app window.
 */
import { app, BrowserWindow, Menu, dialog, ipcMain, shell } from 'electron';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createStudioMiddleware, extractAudioToMedia, importMediaFromPath } from '../server/localStudioPlugin';

// A fixed port keeps the page origin (and so browser-side storage) the same on every launch
const PREFERRED_PORT = 51755;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream',
  '.task': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

interface DesktopConfig {
  /** Folder holding projects/, media/, settings/ … */
  dataDir: string;
}

function configPath(): string {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig(): DesktopConfig {
  if (process.env.SERMONCUTTER_DATA_DIR) return { dataDir: process.env.SERMONCUTTER_DATA_DIR };
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8')) as Partial<DesktopConfig>;
    if (raw.dataDir && typeof raw.dataDir === 'string') return { dataDir: raw.dataDir };
  } catch {
    // First run or unreadable: fall through to the default
  }
  return { dataDir: path.join(app.getPath('userData'), 'data') };
}

function saveConfig(cfg: DesktopConfig): void {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
}

/** Built web app: inside the package next to this file (../dist). */
function webRoot(): string {
  return path.join(__dirname, '..', 'dist');
}

async function serveStatic(root: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let filePath = path.normalize(path.join(root, urlPath));
  if (!filePath.startsWith(root)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  let stat = await fsp.stat(filePath).catch(() => null);
  if (!stat || stat.isDirectory()) {
    // Single-page app: unknown paths get index.html
    filePath = path.join(root, 'index.html');
    stat = await fsp.stat(filePath).catch(() => null);
    if (!stat) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000');
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function startServer(dataDir: string): Promise<number> {
  const root = webRoot();
  const api = createStudioMiddleware(root, { dataRoot: dataDir });
  const server = http.createServer((req, res) => {
    void api(req, res, () => {
      serveStatic(root, req, res).catch((err: Error) => {
        res.statusCode = 500;
        res.end(err.message);
      });
    });
  });
  server.requestTimeout = 0; // long media uploads / YouTube imports
  return new Promise((resolve, reject) => {
    const listen = (port: number) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && port !== 0) listen(0);
        else reject(err);
      });
      server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
    };
    listen(PREFERRED_PORT);
  });
}

function buildMenu(win: BrowserWindow, cfg: DesktopConfig) {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Data Folder',
          click: () => void shell.openPath(cfg.dataDir),
        },
        {
          label: 'Change Data Folder…',
          click: async () => {
            const pick = await dialog.showOpenDialog(win, {
              title: 'Choose the folder Sermon Cutter keeps projects and media in',
              defaultPath: cfg.dataDir,
              properties: ['openDirectory', 'createDirectory'],
            });
            if (pick.canceled || !pick.filePaths[0]) return;
            saveConfig({ dataDir: pick.filePaths[0] });
            await dialog.showMessageBox(win, {
              message: 'Sermon Cutter will restart to use the new data folder.',
              detail: pick.filePaths[0],
            });
            app.relaunch();
            app.exit(0);
          },
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

type BridgeResult = { ok: true; size: number } | { ok: false; error: string };

function registerMediaBridge(dataDir: string) {
  const run = async (job: () => Promise<{ size: number }>): Promise<BridgeResult> => {
    try {
      return { ok: true, size: (await job()).size };
    } catch (err) {
      return { ok: false, error: (err as Error).message || String(err) };
    }
  };
  ipcMain.handle('media:import-file', (_e, a: { filePath: string; id: string; name: string; mimeType: string }) =>
    run(() => importMediaFromPath(dataDir, String(a.id), String(a.filePath), String(a.name), String(a.mimeType))),
  );
  ipcMain.handle('media:extract-audio', (_e, a: { srcId: string; dstId: string; name: string }) =>
    run(() => extractAudioToMedia(dataDir, String(a.srcId), String(a.dstId), String(a.name))),
  );
}

function logCrash(line: string) {
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'crash-log.txt'), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Logging is best effort
  }
}

async function createWindow() {
  const cfg = loadConfig();
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const port = await startServer(cfg.dataDir);
  registerMediaBridge(cfg.dataDir);

  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#09090B',
    title: 'Sermon Cutter',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // keep exports running when the window is in the background
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  buildMenu(win, cfg);

  // If the page crashes (usually out of memory), reload it instead of leaving a blank window.
  // Projects autosave, so the user lands back where they were.
  const appUrl = `http://127.0.0.1:${port}/`;
  let recentCrashes: number[] = [];
  win.webContents.on('render-process-gone', (_e, details) => {
    logCrash(`page process gone: ${details.reason} (exit code ${details.exitCode})`);
    if (details.reason === 'clean-exit' || win.isDestroyed()) return;
    const now = Date.now();
    recentCrashes = [...recentCrashes.filter((t) => now - t < 120_000), now];
    if (recentCrashes.length > 3) {
      void dialog.showMessageBox(win, {
        type: 'error',
        message: 'Sermon Cutter keeps crashing.',
        detail: `Reason: ${details.reason}. Try closing other apps to free memory, then use View → Reload.`,
      });
      return;
    }
    void win.loadURL(appUrl).then(() => {
      void dialog.showMessageBox(win, {
        type: 'warning',
        message: 'Sermon Cutter had to reload.',
        detail:
          details.reason === 'oom'
            ? 'It ran out of memory. Your project was saved automatically.'
            : `The editor stopped unexpectedly (${details.reason}). Your project was saved automatically.`,
      });
    });
  });
  win.webContents.on('unresponsive', () => logCrash('page unresponsive'));

  // Links to websites open in the normal browser, not inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(`http://127.0.0.1:${port}`)) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  await win.loadURL(appUrl);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(createWindow).catch((err: Error) => {
    dialog.showErrorBox('Sermon Cutter could not start', err.stack ?? err.message);
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
