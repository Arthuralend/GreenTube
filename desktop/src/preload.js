'use strict'
// Мост между страницей YouTube и приложением. Работает в изолированном мире,
// а «патчи» (src/page.js) запускает в мире страницы до её собственных скриптов.

const { contextBridge, ipcRenderer, webFrame } = require('electron')

const init = ipcRenderer.sendSync('greentube:init')

if (init) {
  contextBridge.exposeInMainWorld('greentube', {
    getSegments: videoId => ipcRenderer.invoke('greentube:segments', videoId),
    getDislikes: videoId => ipcRenderer.invoke('greentube:dislikes', videoId),
    download: payload => ipcRenderer.invoke('greentube:download', payload),
  })

  let injected = false
  if (typeof contextBridge.executeInMainWorld === 'function') {
    try {
      // Синхронно: патчи успевают встать раньше скриптов YouTube.
      // eslint-disable-next-line no-new-func
      contextBridge.executeInMainWorld({ func: new Function('config', init.script), args: [init.config] })
      injected = true
    } catch (error) {
      console.error('[GreenTube] executeInMainWorld failed', error)
    }
  }
  if (!injected) {
    webFrame.executeJavaScript(`(function (config) {\n${init.script}\n})(${JSON.stringify(init.config)})`)
  }
}
