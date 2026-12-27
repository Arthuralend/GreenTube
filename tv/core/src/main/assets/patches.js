// «Патчи» GreenTube, общие для ТВ-версии YouTube и мобильного сайта: реклама, SponsorBlock,
// состояние плеера и команды приложения. Интерфейс рисует приложение, а не страница.
// Выполняется раньше скриптов YouTube; `config` подставляет YouTubeActivity. Следом в той же
// функции идёт site.js приложения: он определяет isWatch() и currentVideoId() и дополняет commands.

'use strict'

if (window.top !== window || window.__greentube) return

const bridge = window.greentubeBridge
const originalParse = JSON.parse
const post = (type, data = {}) => { try { bridge?.postMessage(JSON.stringify({ type, ...data })) } catch { /* ignore */ } }

// --- Команды от приложения -----------------------------------------------------

const player = () => document.querySelector('.html5-video-player')
const mainVideo = () => document.querySelector('.html5-video-player video') ?? document.querySelector('video')

let speed = 1

function applySpeed() {
  const video = mainVideo()
  if (!video || !isWatch() || video.playbackRate === speed) return
  try { player()?.setPlaybackRate?.(speed) } catch { /* ignore */ }
  video.playbackRate = speed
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
  stats: () => {
    const video = mainVideo()
    const quality = video?.getVideoPlaybackQuality?.()
    post('stats', {
      codec: /codecs="?([^";]+)/.exec(videoType)?.[1] ?? '', width: video?.videoWidth ?? 0, height: video?.videoHeight ?? 0,
      frames: quality?.totalVideoFrames ?? 0, dropped: quality?.droppedVideoFrames ?? 0, page: `${innerWidth}×${innerHeight} ×${devicePixelRatio.toFixed(2)}`,
      fps: smooth.fps, lost: smooth.lost,
    })
  },
  config: next => Object.assign(config, next),
}

Object.defineProperty(window, '__greentube', {
  value: { command: (name, value) => { Promise.resolve(commands[name]?.(value)).catch(() => {}) } },
})

// --- 1. Реклама ------------------------------------------------------------------

const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams']
const isAdItem = item => Boolean(item && typeof item === 'object' &&
  (item.adSlotRenderer || item.richItemRenderer?.content?.adSlotRenderer || item.command?.reelWatchEndpoint?.adClientParams?.isAd))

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
  // Ответ get_watch — массив из ответа плеера и описания видео.
  if (Array.isArray(value)) {
    if (value.length < 16) value.forEach(prune)
    return value
  }
  for (const target of [value, value?.playerResponse]) {
    if (!target || typeof target !== 'object') continue
    for (const key of AD_KEYS) if (Object.prototype.hasOwnProperty.call(target, key)) delete target[key]
  }
  return value
}

// --- 2. Форматы видео, которые устройству по силам ------------------------------------------

// WebView отвечает «поддерживаю AV1» и там, где декодировать его может только процессор.
// Поэтому тяжёлые форматы отклоняем сами; H.264 есть всегда.
// maxHeight — предел качества, smoothHeight — предел для видео 50–60 кадров/с (0 — без ограничений).
const isTooBig = (width, height, fps) => {
  const size = Math.min(width, height)
  return Boolean((config.maxHeight && size > config.maxHeight) || (config.smoothHeight && fps > 30 && size > config.smoothHeight))
}
// config.h264 — просить H.264 вместо VP9: его WebView всегда декодирует аппаратно, а VP9 — не везде.
// noH264 — у этого видео нормального H.264 нет, тогда разрешаем VP9.
let noH264 = false
const isHeavy = (type) => {
  const text = String(type)
  if (!config.av1 && /av01/i.test(text)) return true
  if ((!config.vp9 || (config.h264 && !noH264)) && /vp0?9/i.test(text)) return true
  const number = name => Number(new RegExp(`${name}=(\\d+)`).exec(text)?.[1] ?? 0)
  return isTooBig(number('width') || Infinity, number('height'), number('framerate'))
}
let videoType = ''
if (window.MediaSource) {
  const { isTypeSupported } = MediaSource
  MediaSource.isTypeSupported = type => !isHeavy(type) && isTypeSupported.call(MediaSource, type)
  const { addSourceBuffer } = MediaSource.prototype
  MediaSource.prototype.addSourceBuffer = function (type) {
    if (/^video/i.test(type)) videoType = type
    return addSourceBuffer.call(this, type)
  }
}
const { canPlayType } = HTMLMediaElement.prototype
HTMLMediaElement.prototype.canPlayType = function (type) { return isHeavy(type) ? '' : canPlayType.call(this, type) }
if (window.MediaCapabilities) {
  const { decodingInfo } = MediaCapabilities.prototype
  MediaCapabilities.prototype.decodingInfo = function (query) {
    const video = query?.video
    if (video && (isHeavy(video.contentType) || isTooBig(video.width, video.height, video.framerate))) {
      return Promise.resolve({ supported: false, smooth: false, powerEfficient: false })
    }
    return decodingInfo.call(this, query)
  }
}

/** То же для списка качеств в ответе плеера. Если ничего лёгкого в нём нет, оставляем как было. */
function limitFormats(value) {
  if (Array.isArray(value)) {
    if (value.length < 16) value.forEach(limitFormats)
    return
  }
  for (const target of [value, value?.playerResponse]) {
    const formats = target?.streamingData?.adaptiveFormats
    if (!Array.isArray(formats)) continue
    const isVideo = format => /^video/.test(format.mimeType)
    const best = codec => Math.max(0, ...formats.filter(f => codec.test(f.mimeType) && !isTooBig(f.width, f.height, f.fps)).map(f => Math.min(f.width, f.height)))
    noH264 = best(/avc1/) < Math.min(720, best(/vp0?9/))
    const light = formats.filter(format => !isVideo(format) ||
      (!isHeavy(format.mimeType) && !isTooBig(format.width, format.height, format.fps)))
    if (light.some(isVideo)) target.streamingData.adaptiveFormats = light
  }
}

JSON.parse = function parse(...args) {
  const result = originalParse.apply(this, args)
  try { limitFormats(result) } catch { /* ignore */ }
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
      configurable: true, get: () => stored, set: (value) => { limitFormats(value); stored = config.adblock ? prune(value) : value },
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

// --- 3. SponsorBlock ---------------------------------------------------------------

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

// --- Качество по силам устройству ---------------------------------------------------------

// Запасной путь, если YouTube всё же включил качество выше разрешённого.
function enforceQuality(video) {
  if (!config.maxHeight || config.maxHeight >= 1080 || Math.min(video.videoWidth, video.videoHeight) <= config.maxHeight) return
  try { player()?.setPlaybackQualityRange?.('tiny', 'hd720') } catch { /* ignore */ }
}

// Теряется каждый двенадцатый кадр два раза подряд по 10 секунд — это качество устройству не по силам.
const smooth = { total: 0, dropped: 0, height: 0, bad: 0, at: 0, fps: 0, lost: 0 }
setInterval(() => {
  const video = mainVideo()
  if (!video || !isWatch() || adState !== null) return
  enforceQuality(video)
  const { totalVideoFrames: total = 0, droppedVideoFrames: dropped = 0 } = video.getVideoPlaybackQuality?.() ?? {}
  const height = Math.min(video.videoWidth, video.videoHeight)
  const frames = total - smooth.total
  const whole = !video.paused && !video.seeking && video.readyState >= 3 && height === smooth.height && frames > 150 && performance.now() - smooth.at < 12_000
  smooth.fps = whole ? Math.round(frames * 1000 / (performance.now() - smooth.at)) : 0
  smooth.lost = whole ? Math.round((dropped - smooth.dropped) * 100 / frames) : 0
  if (whole && height > 720 && speed <= 1) {
    smooth.bad = (dropped - smooth.dropped) / frames > 1 / 12 ? smooth.bad + 1 : 0
    if (smooth.bad === 2) { smooth.bad = 0; post('tooHeavy', { height }) }
  } else smooth.bad = 0
  Object.assign(smooth, { total, dropped, height, at: performance.now() })
}, 10_000)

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
  const state = {
    videoId, title, playing: Boolean(video && !video.paused && !video.ended && isWatch()),
    duration: Number.isFinite(video?.duration) ? Math.round(video.duration) : 0,
    width: video?.videoWidth ?? 0, height: video?.videoHeight ?? 0,
  }
  const text = JSON.stringify(state)
  if (text !== lastState) { lastState = text; post('state', { ...state, time: video?.currentTime ?? 0 }) }
}, 500)
// После перемотки приложению нужна новая позиция (для экрана блокировки).
document.addEventListener('seeked', () => { lastState = '' }, true)
