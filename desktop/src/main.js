'use strict'
// GreenTube для Mac: настоящий YouTube в отдельном окне с «патчами» в духе ReVanced —
// без рекламы, со SponsorBlock, счётчиком дизлайков и кнопкой «Скачать».
// Окно как в браузере: панель «назад / вперёд / обновить / домой», вкладки macOS,
// свайпы двумя пальцами, ⌘+клик и «Открыть в новой вкладке».

const {
  app, BaseWindow, WebContentsView, Menu, clipboard, dialog, ipcMain, nativeTheme, net, session, shell,
} = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { ElectronBlocker } = require('@ghostery/adblocker-electron')
const { adsLists } = require('@ghostery/adblocker')

const settings = require('./settings')
const { startDownload, updateYtDlp, downloadsFolder, setStatusListener, setCookieProvider, logFile } = require('./downloader')

const HOME_URL = process.env.GREENTUBE_START_URL || 'https://www.youtube.com/'
const SPONSORBLOCK_API = process.env.GREENTUBE_SPONSORBLOCK_API || 'https://sponsor.ajay.app'
const RYD_API = process.env.GREENTUBE_RYD_API || 'https://returnyoutubedislikeapi.com'
const ADBLOCK_CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
const VIDEO_ID_REGEX = /^[\w-]{11}$/
const TOOLBAR_HEIGHT = 40
const IS_MAC = process.platform === 'darwin'

// Хосты, которые открываются внутри GreenTube. Всё остальное — в браузере по умолчанию.
const APP_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com',
  'accounts.google.com', 'accounts.youtube.com', 'consent.youtube.com', 'consent.google.com',
  'myaccount.google.com', 'gds.google.com',
]
const YOUTUBE_HOSTS = ['youtube.com']
if (process.env.GREENTUBE_START_URL) {
  const testHost = new URL(process.env.GREENTUBE_START_URL).hostname
  APP_HOSTS.push(testHost)
  YOUTUBE_HOSTS.push(testHost)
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

const isYouTubeUrl = url => hostMatches(url, YOUTUBE_HOSTS)
const isWebUrl = url => /^https?:\/\//i.test(url)

/** youtu.be/ID → youtube.com/watch?v=ID, чтобы короткие ссылки открывались в приложении как обычно. */
function normalizeUrl(url) {
  try {
    const parsed = new URL(url)
    if (parsed.hostname === 'youtu.be' && VIDEO_ID_REGEX.test(parsed.pathname.slice(1))) {
      return `https://www.youtube.com/watch?v=${parsed.pathname.slice(1)}`
    }
  } catch { /* как есть */ }
  return url
}

async function isSignedIn() {
  const cookies = await session.defaultSession.cookies.get({ domain: 'youtube.com' })
  return cookies.some(c => c.name === 'SAPISID' || c.name === '__Secure-3PAPISID')
}

let loginDialogOpen = false
/** YouTube требует вход для скачивания: предлагаем войти (или объясняем, что делать). */
async function offerLogin() {
  if (loginDialogOpen) return
  loginDialogOpen = true
  try {
    const tab = focusedTab()
    // Лист, прикреплённый к окну: не блокирует приложение, как отдельное окно.
    const show = options => (tab && !tab.win.isDestroyed() ? dialog.showMessageBox(tab.win, options) : dialog.showMessageBox(options))
    if (await isSignedIn()) {
      await show({
        type: 'warning',
        message: tr('YouTube не дал скачать видео', 'YouTube refused the download'),
        detail: tr(
          'Вы вошли в аккаунт, но YouTube всё равно попросил подтвердить, что вы не робот. Откройте любое видео в GreenTube, подождите немного и попробуйте снова. Если не поможет — меню GreenTube → Обновить yt-dlp.',
          'You are signed in, but YouTube still asked to confirm you are not a bot. Play any video in GreenTube for a bit and try again. If that does not help, use GreenTube → Update yt-dlp.'
        ),
      })
      return
    }
    const { response } = await show({
      type: 'info',
      buttons: [tr('Войти', 'Sign in'), tr('Не сейчас', 'Not now')],
      defaultId: 0,
      cancelId: 1,
      message: tr('Чтобы скачивать, войдите в аккаунт YouTube', 'Sign in to YouTube to download'),
      detail: tr(
        'YouTube отдаёт видео для скачивания только вошедшим пользователям. Войдите один раз в GreenTube — после этого кнопка «Скачать» будет работать.',
        'YouTube only lets signed-in users download. Sign in once in GreenTube and the Download button will work.'
      ),
    })
    if (response === 0 && tab) {
      const next = tab.view.webContents.getURL()
      const back = isYouTubeUrl(next) ? new URL(next).pathname + new URL(next).search : '/'
      tab.view.webContents.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&continue=' +
        encodeURIComponent(`https://www.youtube.com/signin?action_handle_signin=true&next=${encodeURIComponent(back)}`))
    }
  } finally {
    loginDialogOpen = false
  }
}

/** ID видео из ссылки YouTube (watch?v=, youtu.be/, /shorts/, /live/) или null. */
function videoIdFromUrl(url) {
  try {
    const parsed = new URL(normalizeUrl(url))
    if (!hostMatches(parsed.href, YOUTUBE_HOSTS)) return null
    const v = parsed.searchParams.get('v')
    if (parsed.pathname === '/watch' && VIDEO_ID_REGEX.test(v ?? '')) return v
    const m = /^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(parsed.pathname)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/** Пункты «Скачать…» для контекстного меню — запасной путь, если кнопку на странице не видно. */
function downloadMenuItems(videoId, title) {
  const go = payload => () => {
    if (!startDownload({ videoId, title, ...payload })) {
      dialog.showMessageBox({ type: 'info', message: tr('Это видео уже скачивается', 'This video is already downloading') })
    }
  }
  return [{
    label: tr('Скачать', 'Download'),
    submenu: [
      { label: tr('Видео 2160p (4K)', 'Video 2160p (4K)'), click: go({ kind: 'video', maxHeight: 2160 }) },
      { label: tr('Видео 1080p', 'Video 1080p'), click: go({ kind: 'video', maxHeight: 1080 }) },
      { label: tr('Видео 720p', 'Video 720p'), click: go({ kind: 'video', maxHeight: 720 }) },
      { type: 'separator' },
      { label: tr('Только звук (MP3)', 'Audio only (MP3)'), click: go({ kind: 'audio', audioFormat: 'mp3' }) },
      { label: tr('Только звук (M4A)', 'Audio only (M4A)'), click: go({ kind: 'audio', audioFormat: 'm4a' }) },
    ],
  }]
}

// --- User-Agent -------------------------------------------------------------
// Без слова «Electron», чтобы YouTube отдавал обычную версию сайта.
const chromeMajor = process.versions.chrome.split('.')[0]
const CHROME_UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`
// Google не пускает в аккаунт «встроенные браузеры»; для страниц входа
// представляемся Firefox — так делают и другие настольные клиенты YouTube.
const LOGIN_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'
const LOGIN_HOSTS = ['accounts.google.com', 'accounts.youtube.com']
app.userAgentFallback = CHROME_UA

// --- Блокировщик рекламы --------------------------------------------------------
// Ghostery с фильтрами EasyList и uBlock Origin, только сетевая блокировка:
// косметику делаем сами (src/page.js) — так страница работает заметно легче.
// Фильтры слежки (EasyPrivacy) не подключаем: они иногда ломают плеер YouTube.
/** @type {ElectronBlocker | null} */
let blocker = null
/** @type {Promise<void> | null} */
let blockerLoading = null

function loadBlocker() {
  if (blockerLoading) {
    return blockerLoading
  }
  const cachePath = path.join(app.getPath('userData'), 'adblock-network.bin')
  try {
    if (Date.now() - fs.statSync(cachePath).mtimeMs > ADBLOCK_CACHE_MAX_AGE_MS) {
      fs.rmSync(cachePath)
    }
  } catch { /* кэша ещё нет */ }

  blockerLoading = ElectronBlocker.fromLists(
    (url, init) => net.fetch(url, init),
    adsLists,
    { loadCosmeticFilters: false, loadNetworkFilters: true, enableMutationObserver: false },
    { path: cachePath, read: fs.promises.readFile, write: fs.promises.writeFile }
  ).then((engine) => {
    blocker = engine
    if (settings.get('adblock')) {
      blocker.enableBlockingInSession(session.defaultSession)
    }
  }).catch((error) => {
    // Без фильтров реклама всё равно вырезается скриптом страницы.
    console.error('[GreenTube] не удалось загрузить фильтры рекламы', error)
    blockerLoading = null
  })
  return blockerLoading
}

function setAdblock(enabled) {
  if (!blocker) {
    if (enabled) loadBlocker()
    return
  }
  if (enabled) {
    blocker.enableBlockingInSession(session.defaultSession)
  } else {
    blocker.disableBlockingInSession(session.defaultSession)
  }
}

// Прячет рекламные блоки и окно «Блокировщики рекламы запрещены».
// Без тяжёлых селекторов :has() — на огромной странице YouTube они тормозят.
const AD_CSS = `
ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-banner-promo-renderer,
ytd-statement-banner-renderer, ytd-promoted-sparkles-web-renderer, ytd-promoted-video-renderer,
ytd-display-ad-renderer, ytd-compact-promoted-video-renderer, ytd-action-companion-ad-renderer,
ytd-player-legacy-desktop-watch-ads-renderer, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"],
#masthead-ad, #player-ads, .ytp-ad-overlay-container, .ytp-ad-image-overlay, ytd-merch-shelf-renderer,
ytd-enforcement-message-view-model, ytd-mealbar-promo-renderer, yt-mealbar-promo-renderer,
ytd-premium-promo-renderer, .greentube-ad-hidden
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

// --- Окна -------------------------------------------------------------------------

/**
 * @typedef Tab
 * @property {BaseWindow} win
 * @property {WebContentsView} toolbar
 * @property {WebContentsView} view
 * @property {boolean} htmlFullScreen
 * @property {{ url: string, count: number }} retries
 */

/** @type {Map<number, Tab>} id webContents (страницы или панели) → вкладка */
const tabsByContents = new Map()
/** @type {Set<Tab>} */
const tabs = new Set()

const tabOf = contents => tabsByContents.get(contents.id) ?? null

function focusedTab() {
  const win = BaseWindow.getFocusedWindow()
  for (const tab of tabs) {
    if (tab.win === win) return tab
  }
  return [...tabs].at(-1) ?? null
}

function layout(tab) {
  const { width, height } = tab.win.getContentBounds()
  const toolbarHeight = tab.htmlFullScreen ? 0 : TOOLBAR_HEIGHT
  tab.toolbar.setVisible(!tab.htmlFullScreen)
  tab.toolbar.setBounds({ x: 0, y: 0, width, height: TOOLBAR_HEIGHT })
  tab.view.setBounds({ x: 0, y: toolbarHeight, width, height: Math.max(0, height - toolbarHeight) })
}

function sendToolbarState(tab) {
  const wc = tab.view.webContents
  if (tab.toolbar.webContents.isDestroyed() || wc.isDestroyed()) return
  tab.toolbar.webContents.send('toolbar:state', {
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    title: wc.getTitle().replace(/ - YouTube$/, ''),
  })
}

// Один жест может прийти дважды (системный swipe и наш из preload.js) —
// второй переход в течение 700 мс игнорируем.
function gestureAllowed(tab, fromGesture) {
  if (!fromGesture) return true
  const now = Date.now()
  if (now - (tab.lastGesture || 0) < 700) return false
  tab.lastGesture = now
  return true
}
function goBack(tab, fromGesture = false) {
  const history = tab?.view.webContents.navigationHistory
  if (history?.canGoBack() && gestureAllowed(tab, fromGesture)) history.goBack()
}
function goForward(tab, fromGesture = false) {
  const history = tab?.view.webContents.navigationHistory
  if (history?.canGoForward() && gestureAllowed(tab, fromGesture)) history.goForward()
}

/**
 * Новое окно или вкладка.
 * @param {string} [url]
 * @param {{ tabOf?: Tab | null, background?: boolean }} [options]
 *   tabOf — открыть вкладкой в окне этой вкладки (только macOS), background — не переключаться на неё
 */
function createTab(url = HOME_URL, options = {}) {
  const parent = options.tabOf ?? null
  const bounds = parent ? parent.win.getBounds() : settings.get('windowBounds')

  const win = new BaseWindow({
    width: 1280,
    height: 820,
    ...(bounds ?? {}),
    minWidth: 480,
    minHeight: 360,
    title: 'GreenTube',
    backgroundColor: '#0f0f0f',
    tabbingIdentifier: 'greentube',
    show: false,
  })

  const toolbar = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'toolbar-preload.js'),
      partition: 'greentube-toolbar',
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  })
  view.setBackgroundColor('#0f0f0f')
  win.contentView.addChildView(view)
  win.contentView.addChildView(toolbar)

  /** @type {Tab} */
  const tab = { win, toolbar, view, htmlFullScreen: false, retries: { url: '', count: 0 } }
  tabs.add(tab)
  tabsByContents.set(view.webContents.id, tab)
  tabsByContents.set(toolbar.webContents.id, tab)

  attachPageHandlers(tab)

  win.on('resize', () => layout(tab))
  win.on('swipe', (_event, direction) => {
    // Срабатывает, если в настройках трекпада выбрано «Смахивание двумя или тремя пальцами».
    if (direction === 'right') goBack(tab, true)
    else if (direction === 'left') goForward(tab, true)
  })
  win.on('app-command', (_event, command) => {
    if (command === 'browser-backward') goBack(tab)
    else if (command === 'browser-forward') goForward(tab)
  })
  win.on('close', () => {
    if (!win.isFullScreen() && !win.isMaximized()) {
      settings.set('windowBounds', win.getBounds())
    }
  })
  win.on('closed', () => {
    tabs.delete(tab)
    tabsByContents.delete(view.webContents.id)
    tabsByContents.delete(toolbar.webContents.id)
    // WebContentsView не закрывается вместе с окном сам.
    if (!view.webContents.isDestroyed()) view.webContents.close()
    if (!toolbar.webContents.isDestroyed()) toolbar.webContents.close()
  })

  layout(tab)
  toolbar.webContents.loadFile(path.join(__dirname, 'toolbar.html'))
  view.webContents.loadURL(normalizeUrl(url))

  if (parent && IS_MAC) {
    parent.win.addTabbedWindow(win)
    if (options.background) {
      parent.win.focus()
    } else {
      win.show()
    }
  } else {
    win.show()
  }
  layout(tab)
  return tab
}

/** Открыть ссылку так, как просит пользователь. */
function openLink(url, from, disposition) {
  if (!hostMatches(url)) {
    if (isWebUrl(url)) shell.openExternal(url)
    return
  }
  if (disposition === 'new-window') {
    createTab(url)
  } else {
    createTab(url, { tabOf: from, background: disposition === 'background-tab' })
  }
}

/** @param {Tab} tab */
function attachPageHandlers(tab) {
  const wc = tab.view.webContents

  // ⌘+клик, средняя кнопка, target=_blank.
  wc.setWindowOpenHandler(({ url, disposition }) => {
    openLink(url, tab, disposition)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, target) => {
    if (!hostMatches(target)) {
      event.preventDefault()
      if (isWebUrl(target)) shell.openExternal(target)
    }
  })
  wc.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) {
      wc.setUserAgent(hostMatches(url, LOGIN_HOSTS) ? LOGIN_UA : CHROME_UA)
    }
  })

  for (const name of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) {
    wc.on(name, () => sendToolbarState(tab))
  }
  wc.on('page-title-updated', (event, title) => {
    event.preventDefault()
    tab.win.setTitle(title.replace(/ - YouTube$/, '') || 'GreenTube')
  })

  wc.on('dom-ready', () => {
    if (!isYouTubeUrl(wc.getURL())) return
    if (settings.get('adblock')) wc.insertCSS(AD_CSS, { cssOrigin: 'user' })
    if (settings.get('downloadButton')) wc.insertCSS(NO_PREMIUM_DOWNLOAD_CSS, { cssOrigin: 'user' })
  })

  // --- Надёжная загрузка: повтор при ошибке и проверка, что YouTube отрисовался.
  wc.on('did-fail-load', (_event, errorCode, _description, url, isMainFrame) => {
    // -3 — загрузку прервали (обычный переход), это не ошибка.
    if (!isMainFrame || errorCode === -3) return
    retryLoad(tab, url)
  })
  wc.on('did-finish-load', () => {
    const url = wc.getURL()
    if (!isYouTubeUrl(url)) return
    setTimeout(async () => {
      if (wc.isDestroyed() || wc.getURL() !== url || wc.isLoading()) return
      const rendered = await wc.executeJavaScript(
        "!!document.querySelector('ytd-app, ytm-app, #movie_player') || document.body?.childElementCount > 2", true
      ).catch(() => true)
      if (!rendered) retryLoad(tab, url)
      else if (tab.retries.url === url) tab.retries.count = 0
    }, 8000)
  })
  wc.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') retryLoad(tab, wc.getURL() || HOME_URL)
  })
  wc.on('enter-html-full-screen', () => {
    tab.htmlFullScreen = true
    if (!tab.win.isFullScreen()) tab.win.setFullScreen(true)
    layout(tab)
  })
  wc.on('leave-html-full-screen', () => {
    tab.htmlFullScreen = false
    if (tab.win.isFullScreen()) tab.win.setFullScreen(false)
    layout(tab)
  })

  wc.on('context-menu', (_event, params) => showContextMenu(tab, params))
}

/** Не больше 3 повторов подряд для одной страницы. */
function retryLoad(tab, url) {
  if (tab.retries.url !== url) tab.retries = { url, count: 0 }
  if (tab.retries.count >= 3) return
  tab.retries.count += 1
  setTimeout(() => {
    const wc = tab.view.webContents
    if (!wc.isDestroyed()) wc.loadURL(url || HOME_URL)
  }, 1000 * tab.retries.count)
}

/** @param {Tab} tab @param {Electron.ContextMenuParams} params */
function showContextMenu(tab, params) {
  const wc = tab.view.webContents
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const items = []
  const link = params.linkURL && isWebUrl(params.linkURL) ? normalizeUrl(params.linkURL) : ''

  if (link) {
    if (hostMatches(link)) {
      items.push(
        { label: tr('Открыть в новой вкладке', 'Open in New Tab'), click: () => openLink(link, tab, 'foreground-tab') },
        { label: tr('Открыть в новом окне', 'Open in New Window'), click: () => openLink(link, tab, 'new-window') },
      )
    } else {
      items.push({ label: tr('Открыть в браузере', 'Open in Browser'), click: () => shell.openExternal(link) })
    }
    items.push({ label: tr('Скопировать ссылку', 'Copy Link'), click: () => clipboard.writeText(link) })
    const linkVideo = videoIdFromUrl(link)
    if (linkVideo && settings.get('downloadButton')) items.push(...downloadMenuItems(linkVideo, params.linkText || linkVideo))
    items.push({ type: 'separator' })
  } else {
    const pageVideo = videoIdFromUrl(wc.getURL())
    if (pageVideo && settings.get('downloadButton')) {
      items.push(...downloadMenuItems(pageVideo, wc.getTitle().replace(/ - YouTube$/, '')), { type: 'separator' })
    }
  }
  if (params.isEditable) {
    items.push(
      { role: 'cut', label: tr('Вырезать', 'Cut') },
      { role: 'copy', label: tr('Копировать', 'Copy') },
      { role: 'paste', label: tr('Вставить', 'Paste') },
      { type: 'separator' },
    )
  } else if (params.selectionText) {
    items.push({ role: 'copy', label: tr('Копировать', 'Copy') }, { type: 'separator' })
  }
  items.push(
    { label: tr('Назад', 'Back'), enabled: wc.navigationHistory.canGoBack(), click: () => goBack(tab) },
    { label: tr('Вперёд', 'Forward'), enabled: wc.navigationHistory.canGoForward(), click: () => goForward(tab) },
    { label: tr('Обновить', 'Reload'), click: () => wc.reload() },
    { type: 'separator' },
    { label: tr('Скопировать ссылку на страницу', 'Copy Page Link'), click: () => clipboard.writeText(wc.getURL()) },
  )
  Menu.buildFromTemplate(items).popup({ window: tab.win })
}

function reloadAll() {
  for (const tab of tabs) {
    tab.view.webContents.reload()
  }
}

// --- IPC ----------------------------------------------------------------------------

/** Сообщение пришло от страницы YouTube (главный фрейм) в нашем окне. */
function fromYouTube(event) {
  const frame = event.senderFrame
  return frame != null && frame.parent === null && tabOf(event.sender)?.view.webContents === event.sender && isYouTubeUrl(frame.url)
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
          preferH264: settings.get('preferH264'),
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

// Жесты и кнопки мыши «назад/вперёд» со страницы (работают и на страницах входа Google).
ipcMain.on('greentube:navigate', (event, direction) => {
  const tab = tabOf(event.sender)
  if (!tab || tab.view.webContents !== event.sender) return
  if (direction === 'back') goBack(tab, true)
  else if (direction === 'forward') goForward(tab, true)
})

// Кнопки панели.
ipcMain.on('toolbar:command', (event, command) => {
  const tab = tabOf(event.sender)
  if (!tab || tab.toolbar.webContents !== event.sender) return
  const wc = tab.view.webContents
  switch (command) {
    case 'back': goBack(tab); break
    case 'forward': goForward(tab); break
    case 'reload': wc.reload(); break
    case 'stop': wc.stop(); break
    case 'home': wc.loadURL(HOME_URL); break
    case 'new-tab': createTab(HOME_URL, { tabOf: tab }); break
    case 'zoom-window': if (tab.win.isMaximized()) tab.win.unmaximize(); else tab.win.maximize(); break
    default: break
  }
})
ipcMain.on('toolbar:ready', (event) => {
  const tab = tabOf(event.sender)
  if (tab) sendToolbarState(tab)
})

// --- Меню (и настройки GreenTube) -----------------------------------------------
function toggle(key, label) {
  return {
    label,
    type: 'checkbox',
    checked: Boolean(settings.get(key)),
    click: (item) => {
      settings.set(key, item.checked)
      if (key === 'adblock') setAdblock(item.checked)
      reloadAll()
    },
  }
}

function buildMenu() {
  const onTab = fn => () => {
    const tab = focusedTab()
    if (tab) fn(tab)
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
        toggle('preferH264', tr('Предпочитать H.264 (плавнее на старых Mac, до 1080p)', 'Prefer H.264 (smoother on older Macs, up to 1080p)')),
        { type: 'separator' },
        { label: tr('Открыть папку загрузок', 'Open downloads folder'), click: () => { fs.mkdirSync(downloadsFolder(), { recursive: true }); shell.openPath(downloadsFolder()) } },
        { label: tr('Обновить yt-dlp', 'Update yt-dlp'), click: () => updateYtDlp() },
        { label: tr('Журнал скачиваний', 'Download log'), click: () => { if (fs.existsSync(logFile())) shell.showItemInFolder(logFile()); else dialog.showMessageBox({ type: 'info', message: tr('Скачиваний ещё не было', 'No downloads yet') }) } },
        { type: 'separator' },
        { role: 'hide', label: tr('Скрыть GreenTube', 'Hide GreenTube') },
        { role: 'hideOthers', label: tr('Скрыть остальные', 'Hide Others') },
        { role: 'unhide', label: tr('Показать все', 'Show All') },
        { type: 'separator' },
        { role: 'quit', label: tr('Завершить GreenTube', 'Quit GreenTube') },
      ],
    },
    {
      label: tr('Файл', 'File'),
      submenu: [
        { label: tr('Новая вкладка', 'New Tab'), accelerator: 'CmdOrCtrl+T', click: () => createTab(HOME_URL, { tabOf: focusedTab() }) },
        { label: tr('Новое окно', 'New Window'), accelerator: 'CmdOrCtrl+N', click: () => createTab() },
        { type: 'separator' },
        { label: tr('Закрыть вкладку', 'Close Tab'), accelerator: 'CmdOrCtrl+W', click: onTab(tab => tab.win.close()) },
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
          click: onTab(tab => clipboard.writeText(tab.view.webContents.getURL())),
        },
      ],
    },
    {
      label: tr('Вид', 'View'),
      submenu: [
        { label: tr('Назад', 'Back'), accelerator: 'CmdOrCtrl+[', click: onTab(goBack) },
        { label: tr('Вперёд', 'Forward'), accelerator: 'CmdOrCtrl+]', click: onTab(goForward) },
        { label: tr('Главная', 'Home'), accelerator: 'CmdOrCtrl+Shift+H', click: onTab(tab => tab.view.webContents.loadURL(HOME_URL)) },
        { type: 'separator' },
        { label: tr('Обновить', 'Reload'), accelerator: 'CmdOrCtrl+R', click: onTab(tab => tab.view.webContents.reload()) },
        { label: tr('Реальный размер', 'Actual Size'), accelerator: 'CmdOrCtrl+0', click: onTab(tab => tab.view.webContents.setZoomLevel(0)) },
        { label: tr('Увеличить', 'Zoom In'), accelerator: 'CmdOrCtrl+Plus', click: onTab(tab => tab.view.webContents.setZoomLevel(tab.view.webContents.getZoomLevel() + 0.5)) },
        { label: tr('Уменьшить', 'Zoom Out'), accelerator: 'CmdOrCtrl+-', click: onTab(tab => tab.view.webContents.setZoomLevel(tab.view.webContents.getZoomLevel() - 0.5)) },
        { type: 'separator' },
        { role: 'togglefullscreen', label: tr('Полноэкранный режим', 'Toggle Full Screen') },
      ],
    },
    {
      label: tr('Окно', 'Window'),
      submenu: [
        { role: 'minimize', label: tr('Свернуть', 'Minimize') },
        { role: 'zoom', label: tr('Изменить масштаб', 'Zoom') },
        ...(IS_MAC
          ? [
              { type: 'separator' },
              { role: 'selectNextTab', label: tr('Следующая вкладка', 'Show Next Tab'), accelerator: 'Ctrl+Tab' },
              { role: 'selectPreviousTab', label: tr('Предыдущая вкладка', 'Show Previous Tab'), accelerator: 'Ctrl+Shift+Tab' },
              { role: 'showAllTabs', label: tr('Показать все вкладки', 'Show All Tabs') },
              { role: 'toggleTabBar', label: tr('Показать/скрыть панель вкладок', 'Toggle Tab Bar') },
              { role: 'mergeAllWindows', label: tr('Объединить все окна', 'Merge All Windows') },
              { role: 'moveTabToNewWindow', label: tr('Переместить вкладку в новое окно', 'Move Tab to New Window') },
              { type: 'separator' },
              { role: 'front', label: tr('Все окна — на передний план', 'Bring All to Front') },
            ]
          : []),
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
    const tab = focusedTab()
    if (tab) {
      if (tab.win.isMinimized()) tab.win.restore()
      tab.win.focus()
    }
  })

  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'system'
    // Ход скачивания — во все вкладки YouTube (страница показывает всплывашку).
    setStatusListener((status) => {
      for (const tab of tabs) {
        const wc = tab.view.webContents
        if (!wc.isDestroyed() && isYouTubeUrl(wc.getURL())) wc.send('greentube:download-status', status)
      }
      if (status.state === 'error' && status.needsLogin) setTimeout(offerLogin, 300)
    })
    // Cookies аккаунта для yt-dlp — только YouTube и Google.
    setCookieProvider(async () => {
      const all = await session.defaultSession.cookies.get({})
      return all.filter(c => /(^|\.)(youtube\.com|google\.com)$/.test(c.domain.replace(/^\./, '')))
    })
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

    // Фильтры включаем до загрузки страницы (из кэша это мгновенно),
    // но окно не держим дольше 3 секунд, если их ещё нужно скачать.
    if (settings.get('adblock')) {
      await Promise.race([loadBlocker(), new Promise(resolve => setTimeout(resolve, 3000))])
    }
    createTab()

    app.on('activate', () => {
      if (tabs.size === 0) createTab()
    })
  })

  app.on('window-all-closed', () => {
    if (!IS_MAC) app.quit()
  })
}
