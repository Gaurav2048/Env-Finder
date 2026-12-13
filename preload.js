const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('envFinder', {
  getState: () => ipcRenderer.invoke('state:get'),
  addRoots: () => ipcRenderer.invoke('roots:add'),
  removeRoot: (r) => ipcRenderer.invoke('roots:remove', r),
  setSkip: (list) => ipcRenderer.invoke('skip:set', list),
  startScan: () => ipcRenderer.invoke('scan:start'),
  cancelScan: () => ipcRenderer.invoke('scan:cancel'),
  onProgress: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('scan:progress', fn);
    return () => ipcRenderer.removeListener('scan:progress', fn);
  },
  onStateChanged: (cb) => ipcRenderer.on('state:changed', (_e, s) => cb(s)),
  reveal: (p) => ipcRenderer.invoke('file:reveal', p),
  open: (p) => ipcRenderer.invoke('file:open', p),
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),
  clearMissing: () => ipcRenderer.invoke('records:clearMissing'),
  forgetAll: () => ipcRenderer.invoke('records:forgetAll'),
  exportTokens: (format) => ipcRenderer.invoke('tokens:export', format),
  revealStore: () => ipcRenderer.invoke('store:reveal'),
});
