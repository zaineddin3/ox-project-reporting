const { contextBridge, ipcRenderer } = require('electron');
const cfg = ipcRenderer.sendSync('get-config');
if (cfg) contextBridge.exposeInMainWorld('OX_CONFIG', cfg);
contextBridge.exposeInMainWorld('oxDesktop', {
  // this desktop app's version (from 1.3.0; the page tells older ones an update is ready)
  appVersion: (() => { try { return ipcRenderer.sendSync('get-version'); } catch { return ''; } })(),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  getSettings: () => ipcRenderer.sendSync('get-settings'),
  saveSettings: s => ipcRenderer.invoke('save-settings', s),
  // Pull from Dashpivot: read a job's sign-ins / Weekly Timesheets / app ids in the desktop app's Dashpivot window
  dashpivot: {
    version: 1,
    pull: q => ipcRenderer.invoke('dp-pull', q),
    show: () => ipcRenderer.invoke('dp-show'),
    onProgress: cb => { const h = (_e, p) => { try { cb(p); } catch (e) { /* ignore */ } }; ipcRenderer.on('dp-progress', h); return () => ipcRenderer.removeListener('dp-progress', h); }
  }
});
