'use strict'
// Мост для панели «назад / вперёд / обновить / домой».

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('greentubeToolbar', {
  command: name => ipcRenderer.send('toolbar:command', name),
  onState: (handler) => {
    ipcRenderer.on('toolbar:state', (_event, state) => handler(state))
    ipcRenderer.send('toolbar:ready')
  },
  isMac: process.platform === 'darwin',
})
