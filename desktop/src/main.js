'use strict'
// GreenTube для Mac: настоящий YouTube в отдельном окне с «патчами» в духе ReVanced —
// без рекламы, со SponsorBlock, счётчиком дизлайков и кнопкой «Скачать».

const { app, BrowserWindow, Menu, ipcMain, net, session, shell } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { ElectronBlocker } = require('@ghostery/adblocker-electron')

const settings = require('./settings')
const { startDownload, updateYtDlp, downloadsFolder } = require('./downloader')

const HOME_URL = process.env.GREENTUBE_START_URL || 'https://www.youtube.com/'
const SPONSORBLOCK_API = process.env.GREENTUBE_SPONSORBLOCK_API || 'https://sponsor.ajay.app'
const RYD_API = process.env.GREENTUBE_RYD_API || 'https://returnyoutubedislikeapi.com'
const ADBLOCK_CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
const VIDEO_ID_REGEX = /^[\w-]{11}$/

// Хосты, которые открываются внутри GreenTube. Всё остальное — в браузере по умолчанию.
const APP_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com',
  'accounts.google.com', 'accounts.youtube.com', 'consent.youtube.com', 'consent.google.com',
  'myaccount.google.com', 'gds.google.com',
]
if (process.env.GREENTUBE_START_URL) {
  APP_HOSTS.push(new URL(process.env.GREENTUBE_START_URL).hostname)
}

const isRussian = () => app.getLocale().toLowerCase().startsWith('ru')
const tr = (ru, en) => (isRussian() ? ru : en)

/**
 * @param {string} url
 * @param {string[]} [hosts]
 */
function hostMatches(url, hosts = APP_HOSTS) {
  try {
    const { protocol, hostname } = new URL(url)
    if (!['https:', 'http:'].includes(protocol)) {
      return false
    }
    return hosts.some(host => hostname === host || hostname.endsWith(`.${host}`))
  } catch {
    return false
  }
}

const isYouTubeUrl = url => hostMatches(url, ['youtube.com', ...(process.env.GREENTUBE_START_URL ? [new URL(HOME_URL).hostname] : [])])

// --- User-Agent -------------------------------------------------------------
// Без слова «Electron», чтобы YouTube отдавал обычную версию сайта.
const chromeMajor = process.versions.chrome.split('.')[0]
const CHROME_UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`
// Google не пускает в аккаунт «встроенные браузеры»; для страниц входа
// представляемся Firefox — так делают и другие настольные клиенты YouTube.
const LOGIN_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'
const LOGIN_HOSTS = ['accounts.google.com', 'accounts.youtube.com']
app.userAgentFallback = CHROME_UA

// --- Блокировщик рекламы (Ghostery: EasyList + фильтры uBlock Origin) -----------
/** @type {ElectronBlocker | null} */
let blocker = null

async function enableAdblock() {
  if (blocker !== null) {
    blocker.enableBlockingInSession(session.defaultSession)
    return
  }
  const cachePath = path.join(app.getPath('userData'), 'adblock-engine.bin')
  try {
    if (Date.now() - fs.statSync(cachePath).mtimeMs > ADBLOCK_CACHE_MAX_AGE_MS) {
      fs.rmSync(cachePath)
    }
  } catch { /* кэша ещё нет */ }

  try {
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking((url, init) => net.fetch(url, init), {
      path: cachePath,
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    })
    blocker.enableBlockingInSession(session.defaultSession)
  } catch (error) {
    // Без списков фильтров реклама всё равно вырезается скриптом страницы.
    console.error('[GreenTube] не удалось загрузить фильтры рекламы', error)
  }
}

function disableAdblock() {
  blocker?.disableBlockingInSession(session.defaultSession)
}

// Прячет рекламные блоки и окно «Блокировщики рекламы запрещены».
const AD_CSS = `
ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-banner-promo-renderer,
ytd-statement-banner-renderer, ytd-promoted-sparkles-web-renderer, ytd-promoted-video-renderer,
ytd-display-ad-renderer, ytd-compact-promoted-video-renderer, ytd-action-companion-ad-renderer,
ytd-player-legacy-desktop-watch-ads-renderer, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"],
ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer), ytd-rich-section-renderer:has(ytd-statement-banner-renderer),
#masthead-ad, #player-ads, .ytp-ad-overlay-container, .ytp-ad-image-overlay, ytd-merch-shelf-renderer,
tp-yt-paper-dialog:has(ytd-enforcement-message-view-model), ytd-enforcement-message-view-model,
ytd-mealbar-promo-renderer, yt-mealbar-promo-renderer, ytd-premium-promo-renderer
{ display: none !important; }
`
const NO_PREMIUM_DOWNLOAD_CSS = 'ytd-download-button-renderer { display: none !important; }'

// --- SponsorBlock и Return YouTube Dislike ------------------------------------
const apiCache = new Map()

async function cachedJson(key, url) {
  const hit = apiCache.get(key)
  if (hit && Date.now() - hit.time < 10 * 60 * 1000) {
    return hit.value
  }
  const response = await net.fetch(url, { headers: { Accept: 'application/json' } })
  // 404 у SponsorBlock означает «сегментов нет».
  const value = response.status === 404 ? null : (response.ok ? await response.json() : null)
  apiCache.set(key, { time: Date.now(), value })
  return value
}

async function getSponsorSegments(videoId) {
  if (!settings.get('sponsorBlock')) {
    return []
  }
  // Запрос по префиксу хэша: сервер не узнаёт, какое именно видео вы смотрите.
  const prefix = crypto.createHash('sha256').update(videoId).digest('hex').slice(0, 4)
  const categories = encodeURIComponent(JSON.stringify(settings.get('sponsorBlockCategories')))
  const url = `${SPONSORBLOCK_API}/api/skipSegments/${prefix}?categories=${categories}&actionTypes=${encodeURIComponent('["skip"]')}`
  const data = await cachedJson(`sb:${prefix}:${categories}`, url)
  const entry = Array.isArray(data) ? data.find(item => item.videoID === videoId) : null
  return (entry?.segments ?? [])
    .filter(s => Array.isArray(s.segment) && s.segment.length === 2)
    .map(s => ({ start: Number(s.segment[0]), end: Number(s.segment[1]), category: String(s.category) }))
}

async function getDislikes(videoId) {
  if (!settings.get('dislikes')) {
    return null
  }
  const data = await cachedJson(`ryd:${videoId}`, `${RYD_API}/votes?videoId=${videoId}`)
  return typeof data?.dislikes === 'number' ? data.dislikes : null
}

// --- IPC со страницей YouTube --------------------------------------------------
/** @param {Electron.IpcMainEvent | Electron.IpcMainInvokeEvent} event */
function fromYouTube(event) {
  const frame = event.senderFrame
  return frame != null && frame.parent === null && isYouTubeUrl(frame.url)
}

const PAGE_SCRIPT = fs.readFileSync(path.join(__dirname, 'page.js'), 'utf8')

ipcMain.on('greentube:init', (event) => {
  event.returnValue = fromYouTube(event)
    ? {
        script: PAGE_SCRIPT,
        config: {
          adblock: settings.get('adblock'),
          sponsorBlock: settings.get('sponsorBlock'),
          dislikes: settings.get('dislikes'),
          downloadButton: settings.get('downloadButton'),
          lang: isRussian() ? 'ru' : 'en',
        },
      }
    : null
})

ipcMain.handle('greentube:segments', (event, videoId) =>
  fromYouTube(event) && VIDEO_ID_REGEX.test(String(videoId)) ? getSponsorSegments(videoId).catch(() => []) : [])

ipcMain.handle('greentube:dislikes', (event, videoId) =>
  fromYouTube(event) && VIDEO_ID_REGEX.test(String(videoId)) ? getDislikes(videoId).catch(() => null) : null)

ipcMain.handle('greentube:download', (event, payload) =>
  fromYouTube(event) && settings.get('downloadButton') ? startDownload(payload) : false)

// --- Окна -----------------------------------------------------------------------
/** @param {string} [url] */
function createWindow(url = HOME_URL) {
  const bounds = settings.get('windowBounds')
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    ...(bounds ?? {}),
    minWidth: 480,
    minHeight: 360,
    title: 'GreenTube',
    backgroundColor: '#0f0f0f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  })

  const { webContents } = win

  // Ссылки на другие сайты — в обычный браузер.
  webContents.setWindowOpenHandler(({ url: target }) => {
    if (hostMatches(target)) {
      createWindow(target)
    } else if (/^https?:/.test(target)) {
      shell.openExternal(target)
    }
    return { action: 'deny' }
  })
  webContents.on('will-navigate', (event, target) => {
    if (!hostMatches(target)) {
      event.preventDefault()
      if (/^https?:/.test(target)) {
        shell.openExternal(target)
      }
    }
  })
  webContents.on('did-start-navigation', ({ url: target, isMainFrame }) => {
    if (isMainFrame) {
      webContents.setUserAgent(hostMatches(target, LOGIN_HOSTS) ? LOGIN_UA : CHROME_UA)
    }
  })
  webContents.on('dom-ready', () => {
    if (!isYouTubeUrl(webContents.getURL())) {
      return
    }
    if (settings.get('adblock')) {
      webContents.insertCSS(AD_CSS, { cssOrigin: 'user' })
    }
    if (settings.get('downloadButton')) {
      webContents.insertCSS(NO_PREMIUM_DOWNLOAD_CSS, { cssOrigin: 'user' })
    }
  })
  webContents.on('page-title-updated', (event, title) => {
    event.preventDefault()
    win.setTitle(title.replace(/ - YouTube$/, '') || 'GreenTube')
  })

  win.on('close', () => {
    if (!win.isMaximized() && !win.isFullScreen()) {
      settings.set('windowBounds', win.getBounds())
    }
  })

  win.loadURL(url)
  return win
}

function focusedWebContents() {
  return BrowserWindow.getFocusedWindow()?.webContents ?? null
}

function reloadAll() {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.reload()
  }
}

// --- Меню (и настройки GreenTube) -----------------------------------------------
function toggle(key, label) {
  return {
    label,
    type: 'checkbox',
    checked: Boolean(settings.get(key)),
    click: async (item) => {
      settings.set(key, item.checked)
      if (key === 'adblock') {
        if (item.checked) {
          await enableAdblock()
        } else {
          disableAdblock()
        }
      }
      reloadAll()
    },
  }
}

function buildMenu() {
  const navigate = (fn) => () => {
    const wc = focusedWebContents()
    if (wc) fn(wc)
  }

  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    {
      label: 'GreenTube',
      submenu: [
        { role: 'about', label: tr('О GreenTube', 'About GreenTube') },
        { type: 'separator' },
        toggle('adblock', tr('Блокировать рекламу', 'Block ads')),
        toggle('sponsorBlock', tr('SponsorBlock: пропускать спонсорские вставки', 'SponsorBlock: skip sponsored segments')),
        toggle('dislikes', tr('Показывать дизлайки', 'Show dislikes')),
        toggle('downloadButton', tr('Кнопка «Скачать»', 'Download button')),
        { type: 'separator' },
        { label: tr('Открыть папку загрузок', 'Open downloads folder'), click: () => { fs.mkdirSync(downloadsFolder(), { recursive: true }); shell.openPath(downloadsFolder()) } },
        { label: tr('Обновить yt-dlp', 'Update yt-dlp'), click: () => updateYtDlp() },
        { type: 'separator' },
        { role: 'hide', label: tr('Скрыть GreenTube', 'Hide GreenTube') },
        { role: 'hideOthers', label: tr('Скрыть остальные', 'Hide Others') },
        { role: 'unhide', label: tr('Показать все', 'Show All') },
        { type: 'separator' },
        { role: 'quit', label: tr('Завершить GreenTube', 'Quit GreenTube') },
      ],
    },
    {
      label: tr('Правка', 'Edit'),
      submenu: [
        { role: 'undo', label: tr('Отменить', 'Undo') },
        { role: 'redo', label: tr('Повторить', 'Redo') },
        { type: 'separator' },
        { role: 'cut', label: tr('Вырезать', 'Cut') },
        { role: 'copy', label: tr('Копировать', 'Copy') },
        { role: 'paste', label: tr('Вставить', 'Paste') },
        { role: 'selectAll', label: tr('Выбрать всё', 'Select All') },
        { type: 'separator' },
        {
          label: tr('Скопировать ссылку на страницу', 'Copy Page Link'),
          accelerator: 'CmdOrCtrl+Shift+C',
          click: navigate(wc => require('electron').clipboard.writeText(wc.getURL())),
        },
      ],
    },
    {
      label: tr('Вид', 'View'),
      submenu: [
        { label: tr('Назад', 'Back'), accelerator: 'CmdOrCtrl+[', click: navigate(wc => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack()) },
        { label: tr('Вперёд', 'Forward'), accelerator: 'CmdOrCtrl+]', click: navigate(wc => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward()) },
        { label: tr('Главная', 'Home'), accelerator: 'CmdOrCtrl+Shift+H', click: navigate(wc => wc.loadURL(HOME_URL)) },
        { type: 'separator' },
        { role: 'reload', label: tr('Обновить', 'Reload') },
        { role: 'resetZoom', label: tr('Реальный размер', 'Actual Size') },
        { role: 'zoomIn', label: tr('Увеличить', 'Zoom In') },
        { role: 'zoomOut', label: tr('Уменьшить', 'Zoom Out') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: tr('Полноэкранный режим', 'Toggle Full Screen') },
      ],
    },
    {
      label: tr('Окно', 'Window'),
      submenu: [
        { label: tr('Новое окно', 'New Window'), accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
        { role: 'minimize', label: tr('Свернуть', 'Minimize') },
        { role: 'zoom', label: tr('Изменить масштаб', 'Zoom') },
        { role: 'close', label: tr('Закрыть окно', 'Close Window') },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// --- Запуск ---------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(async () => {
    app.setAboutPanelOptions({
      applicationName: 'GreenTube',
      credits: tr(
        'YouTube без рекламы. Блокировка: Ghostery Adblocker (EasyList, uBlock Origin). Сегменты: SponsorBlock. Дизлайки: Return YouTube Dislike. Скачивание: yt-dlp, FFmpeg.',
        'YouTube without ads. Blocking: Ghostery Adblocker (EasyList, uBlock Origin). Segments: SponsorBlock. Dislikes: Return YouTube Dislike. Downloads: yt-dlp, FFmpeg.'
      ),
    })
    buildMenu()

    // Для страниц входа Google: UA Firefox и без Client Hints Chromium.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: LOGIN_HOSTS.map(host => `https://${host}/*`) },
      ({ requestHeaders }, callback) => {
        for (const name of Object.keys(requestHeaders)) {
          if (name.toLowerCase().startsWith('sec-ch-ua')) {
            delete requestHeaders[name]
          }
        }
        requestHeaders['User-Agent'] = LOGIN_UA
        callback({ requestHeaders })
      }
    )

    if (settings.get('adblock')) {
      // Не ждём загрузки фильтров, чтобы окно открылось сразу.
      enableAdblock()
    }
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
