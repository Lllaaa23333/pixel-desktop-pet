'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopPetAPI', {
  setIgnoreMouse(ignore) {
    ipcRenderer.send('pet:set-ignore-mouse', Boolean(ignore));
  },
  showContextMenu(actorId) {
    ipcRenderer.send('pet:show-context-menu', { actorId: actorId || null });
  },
  notifyReady() {
    ipcRenderer.send('pet:renderer-ready');
  },
  reportState(partial) {
    ipcRenderer.send('pet:state-sync', partial || {});
  },
  onCommand(handler) {
    if (typeof handler !== 'function') return () => {};
    const wrapped = (_evt, message) => {
      if (message && typeof message === 'object') {
        handler(message.type, message.payload || {});
      }
    };
    ipcRenderer.on('pet:command', wrapped);
    return () => ipcRenderer.removeListener('pet:command', wrapped);
  },
});
