const { app, BrowserWindow, dialog, shell, Menu, ipcMain, nativeTheme } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

let mainWindow = null;
let localServer = null;

function ensurePersistentSecret(userDataDir) {
  const keyFile = path.join(userDataDir, 'jwt_secret.key');
  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(keyFile, secret, { encoding: 'utf8', mode: 0o600 });
  return secret;
}

function getResourcePath(...segments) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, ...segments);
  }
  return path.resolve(__dirname, '..', ...segments);
}

function resolveMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.pdf': 'application/pdf',
  };
  return map[ext] || 'application/octet-stream';
}

function startEmbeddedServer() {
  const userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });

  // Automatically reuse existing DIPEN SYSTEM database if upgrading to Yantra on the same PC
  const legacyDir = path.join(app.getPath('appData'), 'DIPEN SYSTEM');
  const dbPath = path.join(userDataDir, 'dipen_erp.db');
  const legacyDb = path.join(legacyDir, 'dipen_erp.db');
  if (!fs.existsSync(dbPath) && fs.existsSync(legacyDb)) {
    fs.copyFileSync(legacyDb, dbPath);
    const legacyKey = path.join(legacyDir, 'jwt_secret.key');
    const newKey = path.join(userDataDir, 'jwt_secret.key');
    if (fs.existsSync(legacyKey) && !fs.existsSync(newKey)) {
      fs.copyFileSync(legacyKey, newKey);
    }
    const legacyUploads = path.join(legacyDir, 'uploads');
    const newUploads = path.join(userDataDir, 'uploads');
    if (fs.existsSync(legacyUploads) && !fs.existsSync(newUploads)) {
      fs.cpSync(legacyUploads, newUploads, { recursive: true });
    }
  }

  const uploadDir = path.join(userDataDir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  // Configure runtime environment before requiring bundled backend
  process.env.NODE_ENV = 'production';
  process.env.DB_PATH = dbPath;
  process.env.UPLOAD_DIR = uploadDir;
  process.env.JWT_SECRET = process.env.JWT_SECRET || ensurePersistentSecret(userDataDir);
  process.env.DIPEN_MIGRATION_PATH = getResourcePath('database', 'migrations', '001_init_schema.sql');

  const backendBundlePath = path.join(__dirname, 'dist-server', 'backend.cjs');
  const { getDb, createBackendApp } = require(backendBundlePath);

  // Initialize local SQLite database, migrations & seed data on first desktop launch
  getDb();

  const expressApp = createBackendApp();
  const webDistDir = getResourcePath('dist');

  // Serve compiled Vite frontend + SPA fallback for client-side routes
  expressApp.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return next();
    }
    const safeRel = path.normalize(req.path).replace(/^(\.\.(\/|\\|$))+/, '');
    const candidate = path.join(webDistDir, safeRel === path.sep ? 'index.html' : safeRel);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      res.setHeader('Content-Type', resolveMimeType(candidate));
      return fs.createReadStream(candidate).pipe(res);
    }
    const indexHtml = path.join(webDistDir, 'index.html');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return fs.createReadStream(indexHtml).pipe(res);
  });

  return new Promise((resolve, reject) => {
    const server = http.createServer(expressApp);
    server.on('error', reject);
    // Bind only to localhost on an available OS port (no conflict with port 3000)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

function createMainWindow(startUrl) {
  const iconPath = path.join(__dirname, 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'Yantra — Enterprise Manufacturing ERP',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#081410' : '#0D2B22',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);

  // Open external http/https links in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.loadURL(startUrl);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  ipcMain.on('yantra:set-theme', (_event, mode) => {
    const isDark = mode === 'dark';
    nativeTheme.themeSource = isDark ? 'dark' : 'light';
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(isDark ? '#081410' : '#f4f7f5');
    }
  });

  app.whenReady().then(async () => {
    try {
      const started = await startEmbeddedServer();
      localServer = started.server;
      createMainWindow(started.url);
    } catch (err) {
      dialog.showErrorBox(
        'Yantra Startup Error',
        `Could not start the local ERP engine.\n\n${err && err.message ? err.message : String(err)}`
      );
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (localServer) {
      localServer.close();
      localServer = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
