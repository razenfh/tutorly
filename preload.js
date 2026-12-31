const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  update:(action,prefs)=>ipcRenderer.invoke('update',action,prefs),
  onAvailable:fn=>{ipcRenderer.once('update:available',(_,version)=>fn(version))},
  archive:text=>ipcRenderer.invoke('data:archive',text),
  load: () => ipcRenderer.invoke('data:load'),
  save: (text) => ipcRenderer.invoke('data:save', text),
  saveSync: (text) => ipcRenderer.sendSync('data:saveSync', text),
  copy: (text) => ipcRenderer.invoke('copy', text),
  clipboardImage: () => ipcRenderer.invoke('clipboard:image'),
  saveHtml: (name, html, label) => ipcRenderer.invoke('file:saveHtml', name, html, label),
  exportBackup: (text, label) => ipcRenderer.invoke('backup:export', text, label),
  importBackup: (label) => ipcRenderer.invoke('backup:import', label),
  boardLoad: (id) => ipcRenderer.invoke('board:load', id),
  boardSave: (id, text) => ipcRenderer.invoke('board:save', id, text),
  boardSaveSync: (id, text) => ipcRenderer.sendSync('board:saveSync', id, text),
  notify: body=>ipcRenderer.invoke('notify',body),
  savePng: (name, dataUrl, label) => ipcRenderer.invoke('file:savePng', name, dataUrl, label),
  showDataDir: () => ipcRenderer.invoke('dir:show'),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  googleLogin: (server, lang, done) => ipcRenderer.invoke('google:login', server, lang, done),
  googleCancel: () => ipcRenderer.invoke('google:cancel'),
});
