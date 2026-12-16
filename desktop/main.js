// Oxford Project Reporting desktop app (Electron shell around the same app the website runs).
const { app, BrowserWindow, ipcMain, shell, Menu, Tray, nativeImage, Notification, clipboard } = require('electron');
const dashpivot = require('./dashpivot');
const path = require('path');
const fs = require('fs');

const isMac = process.platform === 'darwin';
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; } }
function writeSettings(s) { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); }
// Connection details can also be shipped with the app in app/config.json (filled in at build time).
function bundledConfig() { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'app', 'config.json'), 'utf8')); } catch { return {}; } }
function config() { const b = bundledConfig(), s = readSettings(); return { supabaseUrl: s.supabaseUrl || b.supabaseUrl || '', supabaseAnonKey: s.supabaseAnonKey || b.supabaseAnonKey || '', appUrl: s.appUrl ?? b.appUrl ?? '' }; }
const configured = c => c.supabaseUrl && c.supabaseAnonKey && !/YOUR_/.test(c.supabaseUrl + c.supabaseAnonKey);

// Keeps running in the background (tray icon by the clock) and starts with Windows, so Dashpivot sign-ins are pulled whenever the
// computer is on (the page pulls them by itself, see dpAutoRun in the app). Turned off from the tray menu or File menu.
const bg = () => readSettings().background !== false;
const startHidden = process.argv.includes('--background');
let tray = null, quitting = false;
function setLogin() {
  if (process.platform === 'linux' || !app.isPackaged) return;
  try { app.setLoginItemSettings({ openAtLogin: bg(), openAsHidden: true, args: ['--background'] }); } catch { /* not allowed here */ }
}
function showWin() { if (!win || win.isDestroyed()) createWindow(false); win.show(); if (win.isMinimized()) win.restore(); win.focus(); }
function pullNow() {
  if (!win || win.isDestroyed()) return;
  win.webContents.executeJavaScript("typeof dpAutoRun==='function'?(DP_AUTO.wait=0,DP_AUTO.force=true,dpAutoRun(),true):false").catch(() => {});
}
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Open OX Project Reporting', click: showWin },
    { label: 'Pull sign-ins from Dashpivot now', click: pullNow },
    { type: 'separator' },
    { label: 'Keep running and start with Windows', type: 'checkbox', checked: bg(), click: (m) => setBg(m.checked) },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } }
  ]);
}
function makeTray() {
  if (tray) { tray.setContextMenu(trayMenu()); return; }
  const img = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('OX Project Reporting: pulls Dashpivot sign-ins while this computer is on');
  tray.on('click', showWin);
  tray.setContextMenu(trayMenu());
}
function setBg(on) {
  writeSettings({ ...readSettings(), background: !!on });
  setLogin(); buildMenu();
  if (on) makeTray(); else if (tray) { tray.destroy(); tray = null; }
}

// Right-click menu. The window has none of its own, so words underlined in red couldn't be fixed: this one offers the spelling
// suggestions (and Add to dictionary) first, then undo, cut, copy, paste and select all in a box, copy for selected text, copy link.
function contextMenu(wc) {
  wc.on('context-menu', (_e, p) => {
    const t = []; const f = p.editFlags || {};
    if (p.isEditable && p.misspelledWord) {
      const sug = (p.dictionarySuggestions || []).slice(0, 6);
      if (sug.length) for (const w of sug) t.push({ label: w, click: () => wc.replaceMisspelling(w) });
      else t.push({ label: 'No spelling suggestions', enabled: false });
      t.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      t.push({ type: 'separator' });
    }
    if (p.isEditable) t.push({ role: 'undo', enabled: !!f.canUndo }, { role: 'redo', enabled: !!f.canRedo }, { type: 'separator' },
      { role: 'cut', enabled: !!f.canCut }, { role: 'copy', enabled: !!f.canCopy }, { role: 'paste', enabled: !!f.canPaste }, { type: 'separator' }, { role: 'selectAll', enabled: !!f.canSelectAll });
    else if (String(p.selectionText || '').trim()) t.push({ role: 'copy' });
    if (p.linkURL && /^https?:/i.test(p.linkURL)) { if (t.length) t.push({ type: 'separator' }); t.push({ label: 'Copy link', click: () => clipboard.writeText(p.linkURL) }); }
    if (!t.length) return;
    Menu.buildFromTemplate(t).popup({ window: BrowserWindow.fromWebContents(wc) || undefined });
  });
}
// spelling in Australian English (colour, organise, metre) where the computer has it, else British, else US; macOS uses its own
function spellLangs(ses) {
  if (isMac) return;
  try { const have = ses.availableSpellCheckerLanguages || []; const l = ['en-AU', 'en-GB', 'en-US'].find((x) => have.includes(x)); if (l) ses.setSpellCheckerLanguages([l]); } catch { /* keep the default */ }
}

let win;
function loadMain() {
  const c = config();
  if (!configured(c)) return win.loadFile(path.join(__dirname, 'app', 'settings.html'));
  const local = () => win.loadFile(path.join(__dirname, 'app', 'index.html'));
  if (c.appUrl) {
    // Load the live website so updates made through Claude appear without reinstalling; fall back to the copy inside the app when offline.
    win.webContents.once('did-fail-load', (_e, code, _d, url, isMain) => { if (isMain !== false) local(); });
    win.loadURL(c.appUrl).catch(local);
  } else local();
}
function openSettings() { win.loadFile(path.join(__dirname, 'app', 'settings.html')); }

function createWindow(hidden) {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 600, backgroundColor: '#1c2732', title: 'Oxford Project Reporting', show: !hidden,
    icon: path.join(__dirname, 'build', 'icon.png'),
    // keep the page's timers running while it's hidden in the tray, so it keeps pulling
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: true }
  });
  contextMenu(win.webContents); spellLangs(win.webContents.session);
  // closing the window leaves the app running in the tray (when that's on); Quit from the tray or File menu ends it
  win.on('close', (e) => {
    if (quitting || !bg()) return;
    e.preventDefault(); win.hide();
    const s = readSettings();
    if (!s.trayTold && Notification.isSupported()) {
      new Notification({ title: 'OX Project Reporting is still running', body: 'It keeps pulling Dashpivot sign-ins in the background. Open or quit it from the icon by the clock.' }).show();
      writeSettings({ ...s, trayTold: true });
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { const c = config(); if (/^https?:/.test(url) && !(c.appUrl && url.startsWith(c.appUrl))) { e.preventDefault(); shell.openExternal(url); } });
  loadMain();
}

ipcMain.on('get-config', e => { const c = config(); e.returnValue = configured(c) ? { supabaseUrl: c.supabaseUrl, supabaseAnonKey: c.supabaseAnonKey } : null; });
ipcMain.on('get-settings', e => { e.returnValue = config(); });
ipcMain.on('get-version', e => { e.returnValue = app.getVersion(); });
ipcMain.handle('save-settings', (_e, s) => { writeSettings({ ...readSettings(), supabaseUrl: (s.supabaseUrl || '').trim(), supabaseAnonKey: (s.supabaseAnonKey || '').trim(), appUrl: (s.appUrl || '').trim() }); loadMain(); return true; });
ipcMain.handle('open-settings', () => openSettings());
ipcMain.handle('open-external', (_e, url) => { if (/^https:/.test(url)) shell.openExternal(url); });
// Pull from Dashpivot (Site diary & hours): only the app's own page may ask, for a fixed set of reads (see dashpivot.js)
function fromApp(e) {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return false;
  const u = (e.senderFrame && e.senderFrame.url) || ''; const c = config();
  if (/^file:/.test(u)) return true;
  try { return !!c.appUrl && new URL(u).origin === new URL(c.appUrl).origin; } catch { return false; }
}
ipcMain.handle('dp-pull', (e, q) => {
  if (!fromApp(e)) throw new Error('Not allowed.');
  const sender = e.sender;
  return dashpivot.pull(q, (p) => { try { if (!sender.isDestroyed()) sender.send('dp-progress', p); } catch { /* the app was closed */ } });
});
ipcMain.handle('dp-show', (e) => { if (!fromApp(e)) throw new Error('Not allowed.'); dashpivot.show(); });

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [{ label: 'Connection settings…', click: openSettings }, { type: 'separator' },
      { label: 'Open Dashpivot (sign in)…', click: () => dashpivot.show() }, { label: 'Pull sign-ins from Dashpivot now', click: pullNow }, { label: 'Sign out of Dashpivot', click: () => dashpivot.signOut() }, { type: 'separator' },
      { label: isMac ? 'Keep running and start at login' : 'Keep running and start with Windows', type: 'checkbox', checked: bg(), click: (m) => setBg(m.checked) }, { type: 'separator' },
      { label: 'Quit', accelerator: isMac ? 'Cmd+Q' : 'Ctrl+Q', click: () => { quitting = true; app.quit(); } }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' }
  ]));
}
buildMenu();

// one copy at a time: opening it again (e.g. from the Start menu while it's in the tray) shows the window
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showWin());
  app.whenReady().then(() => {
    createWindow(startHidden && bg());
    if (bg()) makeTray();
    setLogin();
    app.on('activate', () => showWin());
  });
}
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (!isMac && !bg()) app.quit(); });
