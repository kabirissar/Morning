// The only bridge between the app windows and the background process.
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = new Set(['state', 'settings', 'toast:data', 'blocker:data', 'navigate', 'data-changed', 'notch:state']);

contextBridge.exposeInMainWorld('daybook', {
  call: (channel, ...args) => ipcRenderer.invoke('db:' + channel, ...args),
  on: (event, cb) => {
    if (!EVENTS.has(event)) throw new Error('Unknown event ' + event);
    const fn = (_e, payload) => cb(payload);
    ipcRenderer.on(event, fn);
    return () => ipcRenderer.removeListener(event, fn);
  },
});
