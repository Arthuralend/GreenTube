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
    onDownloadStatus: (handler) => {
      ipcRenderer.on('greentube:download-status', (_event, status) => handler(status))
    },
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

// --- Жесты «назад / вперёд» ----------------------------------------------------
// Событие swipe у окна macOS шлёт только при настройке трекпада «двумя или тремя
// пальцами», поэтому ловим горизонтальную прокрутку двумя пальцами сами.
// Работает в изолированном мире: страница YouTube это не видит и не ломает.

const SWIPE_DISTANCE = 160
let swipeX = 0
let swipeLockedUntil = 0
let swipeResetTimer = null
let arrow = null

function canScrollHorizontally(target) {
  for (let node = target; node && node !== document.documentElement; node = node.parentElement) {
    if (node.nodeType !== 1) continue
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflow = getComputedStyle(node).overflowX
      if (overflow === 'auto' || overflow === 'scroll') return true
    }
    if (node.getAttribute?.('role') === 'slider') return true
  }
  return false
}

function showArrow(direction, progress) {
  if (!document.body) return
  if (!arrow) {
    arrow = document.createElement('div')
    arrow.style.cssText = 'position:fixed;top:50%;z-index:2147483647;width:44px;height:44px;margin-top:-22px;' +
      'border-radius:50%;background:rgba(34,197,94,.92);color:#fff;font:bold 24px/44px -apple-system,sans-serif;' +
      'text-align:center;pointer-events:none;transition:opacity .2s;box-shadow:0 2px 10px rgba(0,0,0,.3)'
    document.documentElement.appendChild(arrow)
  }
  arrow.textContent = direction === 'back' ? '‹' : '›'
  arrow.style.left = direction === 'back' ? '12px' : ''
  arrow.style.right = direction === 'back' ? '' : '12px'
  arrow.style.opacity = String(Math.min(1, progress))
  arrow.style.transform = `scale(${0.6 + 0.4 * Math.min(1, progress)})`
}

function hideArrow() {
  if (arrow) arrow.style.opacity = '0'
}

window.addEventListener('wheel', (event) => {
  if (event.ctrlKey || Date.now() < swipeLockedUntil) return
  const { deltaX, deltaY } = event
  if (Math.abs(deltaX) <= Math.abs(deltaY) * 1.5 || canScrollHorizontally(event.target)) {
    if (Math.abs(deltaY) > 4) { swipeX = 0; hideArrow() }
    return
  }
  swipeX += deltaX
  clearTimeout(swipeResetTimer)
  swipeResetTimer = setTimeout(() => { swipeX = 0; hideArrow() }, 250)

  const direction = swipeX < 0 ? 'back' : 'forward'
  const progress = Math.abs(swipeX) / SWIPE_DISTANCE
  showArrow(direction, progress)
  if (progress >= 1) {
    swipeX = 0
    swipeLockedUntil = Date.now() + 700
    setTimeout(hideArrow, 150)
    ipcRenderer.send('greentube:navigate', direction)
  }
}, { passive: true, capture: true })

// Боковые кнопки мыши «назад» / «вперёд».
window.addEventListener('mouseup', (event) => {
  if (event.button === 3) ipcRenderer.send('greentube:navigate', 'back')
  else if (event.button === 4) ipcRenderer.send('greentube:navigate', 'forward')
}, true)
