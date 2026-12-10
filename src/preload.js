const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  call: (method, ...args) => ipcRenderer.invoke('wallet', method, args),
  receive: (net) => ipcRenderer.invoke('receive', net),
  copy: (text) => ipcRenderer.invoke('copy', text),
  open: (url) => ipcRenderer.invoke('open', url),
  openEtherscanKeys: () => ipcRenderer.invoke('openEtherscanKeys'),
  checkUpdate: () => ipcRenderer.invoke('checkUpdate'),
  appVersion: () => ipcRenderer.invoke('appVersion'),
  dca: (method, ...args) => ipcRenderer.invoke('dca', method, args),
  onDcaStep: (cb) => ipcRenderer.on('dcaStep', (_e, step) => cb(step)),
  openBinance: (which) => ipcRenderer.invoke('openBinance', which),
  publicIp: () => ipcRenderer.invoke('publicIp'),
  vanityStart: (prefix) => ipcRenderer.invoke('vanityStart', prefix),
  vanityStatus: () => ipcRenderer.invoke('vanityStatus'),
  vanityTake: () => ipcRenderer.invoke('vanityTake'),
  vanityStop: () => ipcRenderer.invoke('vanityStop'),
  platform: process.platform,
});
