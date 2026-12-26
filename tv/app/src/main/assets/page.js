// «Патчи» GreenTube для ТВ-версии YouTube (youtube.com/tv). Та же идея, что и в
// desktop/src/page.js, но интерфейс рисует приложение, а не страница: здесь только
// реклама, SponsorBlock, состояние плеера и команды с пульта.
// Выполняется раньше скриптов YouTube; `config` подставляет MainActivity.

'use strict'

if (window.top !== window || window.__greentube) return

const bridge = window.greentubeBridge
const originalParse = JSON.parse
const post = (type, data = {}) => { try { bridge?.postMessage(JSON.stringify({ type, ...data })) } catch { /* ignore */ } }

// --- Команды от приложения -----------------------------------------------------

const player = () => document.querySelector('.html5-video-player')
const mainVideo = () => document.querySelector('.html5-video-player video') ?? document.querySelector('video')
const isWatch = () => /^#\/watch\b/.test(location.hash)
const currentVideoId = () => (isWatch() ? /[?&]v=([\w-]{11})(?![\w-])/.exec(location.hash)?.[1] ?? null : null)

let speed = 1

function applySpeed() {
  const video = mainVideo()
  if (!video || !isWatch() || video.playbackRate === speed) return
  try { player()?.setPlaybackRate?.(speed) } catch { /* ignore */ }
  video.playbackRate = speed
}

/** Команда YouTube TV через его собственный обработчик. */
function resolveCommand(command) {
  for (const entry of Object.values(window._yttv ?? {})) {
    if (typeof entry?.instance?.resolveCommand === 'function') {
      entry.instance.resolveCommand(command)
      return true
    }
  }
  return false
}

function seekTo(time) {
  const video = mainVideo()
  if (!video || !Number.isFinite(video.duration)) return
  video.currentTime = Math.max(0, Math.min(video.duration - 1, time))
  post('position', { time: video.currentTime, duration: video.duration })
}

const commands = {
  toggle: () => { const video = mainVideo(); return video?.paused ? video.play() : video?.pause() },
  play: () => mainVideo()?.play(),
  pause: () => mainVideo()?.pause(),
  seek: delta => seekTo((mainVideo()?.currentTime ?? 0) + delta),
  seekPercent: percent => seekTo((mainVideo()?.duration ?? 0) * percent / 100),
  speed: (value) => { speed = value; applySpeed() },
  search: (query) => {
    try { if (resolveCommand({ searchEndpoint: { query } })) return } catch { /* запасной путь ниже */ }
    location.hash = `#/search?q=${encodeURIComponent(query)}`
  },
  open: (videoId) => { location.hash = `#/watch?v=${videoId}` },
  config: next => Object.assign(config, next),
}

Object.defineProperty(window, '__greentube', {
  value: { command: (name, value) => { Promise.resolve(commands[name]?.(value)).catch(() => {}) } },
})

// Пункт «Выйти» в самом YouTube закрывает окно — закрываем приложение.
window.close = () => post('exit')

// Интерфейс рассчитан на 1920×1080, а WebView на ТВ сообщает странице вдвое меньше.
function fixViewport() {
  if (!document.head) return
  const meta = document.querySelector('meta[name=viewport]') ?? document.head.appendChild(document.createElement('meta'))
  if (meta.content !== 'width=1920') { meta.name = 'viewport'; meta.content = 'width=1920' }
}
const headWatcher = new MutationObserver(() => { if (document.head) { fixViewport(); headWatcher.disconnect() } })
headWatcher.observe(document, { childList: true, subtree: true })
document.addEventListener('DOMContentLoaded', fixViewport)

// --- 1. Реклама ------------------------------------------------------------------

const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams']
const isAdItem = item => Boolean(item && typeof item === 'object' &&
  (item.adSlotRenderer || item.command?.reelWatchEndpoint?.adClientParams?.isAd))

/** Убирает рекламные карточки из лент и полки, в которых не было ничего, кроме рекламы. */
function stripAds(node) {
  if (node === null || typeof node !== 'object') return false
  let removed = false
  if (Array.isArray(node)) {
    for (let i = node.length - 1; i >= 0; i--) {
      if (isAdItem(node[i])) {
        node.splice(i, 1)
        removed = true
      } else if (stripAds(node[i])) {
        if (node[i].shelfRenderer?.content?.horizontalListRenderer?.items?.length === 0) node.splice(i, 1)
        removed = true
      }
    }
    return removed
  }
  for (const key in node) {
    if (stripAds(node[key])) removed = true
  }
  return removed
}

function prune(value) {
  for (const target of [value, value?.playerResponse]) {
    if (!target || typeof target !== 'object') continue
    for (const key of AD_KEYS) if (Object.prototype.hasOwnProperty.call(target, key)) delete target[key]
  }
  return value
}

JSON.parse = function parse(...args) {
  const result = originalParse.apply(this, args)
  if (config.adblock) {
    try {
      prune(result)
      // Обходим всю ленту, только если реклама в ней точно есть: процессоры в ТВ слабые.
      const text = args[0]
      if (typeof text === 'string' && (text.includes('"adSlotRenderer"') || text.includes('"adClientParams"'))) stripAds(result)
    } catch { /* ignore */ }
  }
  return result
}
Response.prototype.json = function json() { return this.text().then(text => JSON.parse(text)) }

for (const name of ['ytInitialPlayerResponse', 'playerResponse']) {
  let stored
  try {
    Object.defineProperty(window, name, {
      configurable: true, get: () => stored, set: (value) => { stored = config.adblock ? prune(value) : value },
    })
  } catch { /* ignore */ }
}

// Если реклама всё же запустилась — проматываем её без звука.
let adState = null
setInterval(() => {
  const video = mainVideo()
  if (!video) return
  if (config.adblock && player()?.classList.contains('ad-showing')) {
    adState ??= { muted: video.muted }
    video.muted = true
    if (Number.isFinite(video.duration) && video.duration > 0) video.currentTime = video.duration
  } else if (adState !== null) {
    video.muted = adState.muted
    adState = null
    post('adSkipped')
  }
}, 250)

// --- 2. SponsorBlock ---------------------------------------------------------------

let segments = { videoId: null, list: [], skipped: new Set() }
if (bridge) {
  bridge.onmessage = (event) => {
    const message = originalParse(event.data)
    if (message.type === 'segments' && message.videoId === segments.videoId) segments.list = message.segments
  }
}

document.addEventListener('timeupdate', (event) => {
  const video = event.target
  if (!config.sponsorBlock || adState !== null || video !== mainVideo() || currentVideoId() !== segments.videoId) return
  const now = video.currentTime
  for (const segment of segments.list) {
    if (now >= segment.start && now < segment.end - 0.5 && !segments.skipped.has(segment)) {
      segments.skipped.add(segment)
      video.currentTime = Math.min(segment.end, video.duration || segment.end)
      post('segmentSkipped', { category: segment.category })
      return
    }
  }
}, true)

// YouTube сбрасывает скорость на каждом новом видео — возвращаем выбранную.
document.addEventListener('playing', () => { if (speed !== 1) applySpeed() }, true)

// --- Состояние для приложения ----------------------------------------------------------

let lastState = ''
let ready = false
setInterval(() => {
  const videoId = currentVideoId()
  if (videoId !== segments.videoId) {
    segments = { videoId, list: [], skipped: new Set() }
    if (videoId) post('segments', { videoId })
  }
  if (!ready && document.getElementsByTagName('*').length > 60) { ready = true; post('ready') }
  const video = mainVideo()
  let title = ''
  try { title = player()?.getVideoData?.()?.title ?? '' } catch { /* ignore */ }
  const state = { videoId, title, playing: Boolean(video && !video.paused && !video.ended && isWatch()) }
  const text = JSON.stringify(state)
  if (text !== lastState) { lastState = text; post('state', state) }
}, 500)
