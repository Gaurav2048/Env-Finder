const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { scan, describeFile, DEFAULT_SKIP } = require('./scanner');

// ---------- persistent store ----------
// The record contains real secret values, so it is encrypted with the OS keychain
// (macOS Keychain / Windows DPAPI / libsecret on Linux) whenever that is available.
const storePath = () => path.join(app.getPath('userData'), 'env-vault.json');

function defaultState() {
  return { roots: [os.homedir()], skip: DEFAULT_SKIP, lastScan: null, records: {} };
}

let state = defaultState();
let encrypted = false;

function canEncrypt() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    // On Linux without a keyring Electron falls back to a hard-coded key — treat that as unencrypted.
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend &&
        safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
    return true;
  } catch {
    return false;
  }
}

function loadState() {
  try {
    const file = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    const raw = file.encrypted
      ? JSON.parse(safeStorage.decryptString(Buffer.from(file.data, 'base64')))
      : file.data || file;
    state = { ...defaultState(), ...raw };
  } catch {
    state = defaultState();
  }
}

function saveState() {
  encrypted = canEncrypt();
  const json = JSON.stringify(state);
  const file = encrypted
    ? { encrypted: true, data: safeStorage.encryptString(json).toString('base64') }
    : { encrypted: false, data: state };
  const tmp = storePath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(file), { mode: 0o600 });
  fs.renameSync(tmp, storePath());
}

const isUnder = (file, root) => {
  const rel = path.relative(root, file);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// ---------- window ----------
let win;
let scanController = null;
const startHidden = process.argv.includes('--hidden');

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(true);
  else { win.show(); win.focus(); }
}

function createWindow(show = true) {
  win = new BrowserWindow({
    show,
    width: 1240,
    height: 780,
    minWidth: 860,
    minHeight: 520,
    backgroundColor: '#0f1115',
    title: 'Env Finder',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// Only one copy of the app runs; opening it again just brings the window forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    loadState();
    encrypted = canEncrypt();
    createWindow(!startHidden);
    app.on('activate', showWindow);
    // Started at login: refresh the record quietly in the background.
    if (startHidden) runScan().catch(() => {});
  });
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---------- IPC ----------
const publicState = () => ({
  roots: state.roots,
  skip: state.skip,
  lastScan: state.lastScan,
  records: Object.values(state.records),
  storePath: storePath(),
  encrypted,
  scanning: !!scanController,
});

ipcMain.handle('state:get', () => publicState());

ipcMain.handle('roots:add', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Choose folders to scan',
    properties: ['openDirectory', 'multiSelections'],
  });
  if (res.canceled) return publicState();
  for (const p of res.filePaths) if (!state.roots.includes(p)) state.roots.push(p);
  saveState();
  return publicState();
});

ipcMain.handle('roots:remove', (_e, root) => {
  state.roots = state.roots.filter((r) => r !== root);
  saveState();
  return publicState();
});

ipcMain.handle('skip:set', (_e, list) => {
  state.skip = list.map((s) => s.trim()).filter(Boolean);
  saveState();
  return publicState();
});

ipcMain.handle('scan:start', () => runScan());

async function runScan() {
  if (scanController || !state.roots.length) return publicState();
  scanController = new AbortController();
  const started = Date.now();
  const roots = [...state.roots];

  const result = await scan(roots, {
    skip: state.skip,
    signal: scanController.signal,
    onProgress: (p) => win && !win.isDestroyed() && win.webContents.send('scan:progress', p),
  });

  const now = Date.now();
  const seen = new Set();
  for (const f of result.files) {
    seen.add(f.path);
    const prev = state.records[f.path];
    state.records[f.path] = {
      ...f,
      firstSeen: prev ? prev.firstSeen : now,
      lastSeen: now,
      missing: false,
    };
  }

  // Files recorded earlier under a scanned folder that are gone now are kept, but flagged missing,
  // so their last-known values are still available.
  if (!result.cancelled) {
    for (const rec of Object.values(state.records)) {
      if (seen.has(rec.path) || !roots.some((r) => isUnder(rec.path, r))) continue;
      if (!fs.existsSync(rec.path)) rec.missing = true;
    }
  }

  state.lastScan = {
    at: now,
    durationMs: now - started,
    dirsScanned: result.dirsScanned,
    files: result.files.length,
    errors: result.errors,
    cancelled: result.cancelled,
  };
  scanController = null;
  saveState();
  if (win && !win.isDestroyed()) win.webContents.send('state:changed', publicState());
  return publicState();
}

ipcMain.handle('scan:cancel', () => {
  if (scanController) scanController.abort();
  return true;
});

const known = (p) => Object.prototype.hasOwnProperty.call(state.records, p);

ipcMain.handle('file:reveal', (_e, p) => { if (known(p)) shell.showItemInFolder(p); });
ipcMain.handle('file:open', (_e, p) => (known(p) ? shell.openPath(p) : 'Unknown file'));
ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text)); });

ipcMain.handle('records:clearMissing', () => {
  for (const [k, v] of Object.entries(state.records)) if (v.missing) delete state.records[k];
  saveState();
  return publicState();
});

ipcMain.handle('records:forgetAll', () => {
  state.records = {};
  state.lastScan = null;
  saveState();
  return publicState();
});

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

ipcMain.handle('tokens:export', async (_e, format) => {
  const res = await dialog.showSaveDialog(win, {
    title: 'Export tokens (plain text — contains your secrets)',
    defaultPath: format === 'json' ? 'env-tokens.json' : 'env-tokens.csv',
  });
  if (res.canceled || !res.filePath) return false;
  const rows = [];
  for (const r of Object.values(state.records)) {
    for (const e of r.entries || []) {
      rows.push({ project: r.project, key: e.key, value: e.value, file: r.path, missing: !!r.missing });
    }
  }
  const out = format === 'json'
    ? JSON.stringify(rows, null, 2)
    : ['project,key,value,file,missing', ...rows.map((x) => [x.project, x.key, x.value, x.file, x.missing].map(csvCell).join(','))].join('\n');
  fs.writeFileSync(res.filePath, out, { mode: 0o600 });
  return true;
});

ipcMain.handle('store:reveal', () => shell.showItemInFolder(storePath()));
