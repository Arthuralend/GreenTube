// «Патчи» GreenTube для страницы YouTube — аналог патчей ReVanced.
// Выполняется в мире страницы до скриптов YouTube; `config` передаёт preload.js.
// Важно: YouTube включает Trusted Types, поэтому никакого innerHTML —
// только createElement/textContent.

'use strict'

if (window.__greentube) {
  return
}
Object.defineProperty(window, '__greentube', { value: true })

const api = window.greentube
const TEXT = {
  ru: {
    download: 'Скачать',
    video: q => `Видео ${q} (MP4)`,
    audio: f => `Только звук (${f})`,
    started: 'Скачивание началось — файл появится в «Загрузки/GreenTube»',
    notStarted: 'Не удалось начать скачивание',
    skipped: c => `SponsorBlock: пропущено — ${SB_NAMES.ru[c] ?? c}`,
    adSkipped: 'Реклама пропущена',
    progress: (title, p) => `Скачивание ${p}% — ${title}`,
    done: file => `Скачано: ${file} (папка «Загрузки/GreenTube»)`,
    failed: message => `Не удалось скачать: ${message}`,
  },
  en: {
    download: 'Download',
    video: q => `Video ${q} (MP4)`,
    audio: f => `Audio only (${f})`,
    started: 'Downloading — the file will appear in Downloads/GreenTube',
    notStarted: 'Could not start the download',
    skipped: c => `SponsorBlock: skipped ${SB_NAMES.en[c] ?? c}`,
    adSkipped: 'Ad skipped',
    progress: (title, p) => `Downloading ${p}% — ${title}`,
    done: file => `Downloaded: ${file} (Downloads/GreenTube)`,
    failed: message => `Download failed: ${message}`,
  },
}
const SB_NAMES = {
  ru: { sponsor: 'спонсорская вставка', selfpromo: 'самореклама', interaction: 'просьба подписаться', intro: 'заставка', outro: 'концовка', preview: 'анонс', music_offtopic: 'не музыка', filler: 'отступление' },
  en: { sponsor: 'sponsor', selfpromo: 'self-promotion', interaction: 'interaction reminder', intro: 'intro', outro: 'outro', preview: 'preview', music_offtopic: 'non-music', filler: 'filler' },
}
const t = TEXT[config.lang] ?? TEXT.en

// ---------------------------------------------------------------------------
// Общие утилиты
// ---------------------------------------------------------------------------

function currentVideoId() {
  try {
    const url = new URL(location.href)
    if (url.pathname === '/watch') {
      const id = url.searchParams.get('v')
      return id && /^[\w-]{11}$/.test(id) ? id : null
    }
    const match = url.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})/)
    return match ? match[1] : null
  } catch {
    return null
  }
}

const isWatchPage = () => location.pathname === '/watch'

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function mainVideo() {
  return document.querySelector('#movie_player video') ?? document.querySelector('video')
}

let toastNode = null
let toastTimer = 0
function toast(text, { error = false, ms = 3500 } = {}) {
  if (!document.body) return
  if (!toastNode) {
    toastNode = el('div', 'greentube-toast')
    Object.assign(toastNode.style, {
      position: 'fixed', left: '24px', bottom: '24px', zIndex: '99999',
      padding: '12px 16px', borderRadius: '8px', maxWidth: '420px',
      background: 'rgba(28, 28, 28, 0.95)', color: '#fff',
      font: '500 14px/1.4 Roboto, -apple-system, Arial, sans-serif',
      boxShadow: '0 4px 16px rgba(0,0,0,.4)', borderLeft: '4px solid #22c55e',
      transition: 'opacity .2s', opacity: '0', pointerEvents: 'none',
    })
  }
  if (!toastNode.isConnected) document.body.appendChild(toastNode)
  toastNode.textContent = text
  toastNode.style.borderLeftColor = error ? '#ef4444' : '#22c55e'
  toastNode.style.opacity = '1'
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastNode.style.opacity = '0' }, ms)
}

// ---------------------------------------------------------------------------
// 0. H.264 вместо VP9/AV1: старые Mac декодируют их программно, отсюда рывки
// ---------------------------------------------------------------------------

if (config.preferH264) {
  const HEAVY = /vp0?9|vp8|av01|av1/i
  if (window.MediaSource?.isTypeSupported) {
    const original = MediaSource.isTypeSupported.bind(MediaSource)
    MediaSource.isTypeSupported = type => (HEAVY.test(String(type)) ? false : original(type))
  }
  const originalCanPlay = HTMLMediaElement.prototype.canPlayType
  HTMLMediaElement.prototype.canPlayType = function canPlayType(type) {
    return HEAVY.test(String(type)) ? '' : originalCanPlay.call(this, type)
  }
}

// ---------------------------------------------------------------------------
// 1. Реклама: вырезаем её из ответов YouTube и пропускаем то, что проскочило
// ---------------------------------------------------------------------------

if (config.adblock) {
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams']
  const hasOwn = Object.prototype.hasOwnProperty

  const prune = (value, depth = 0) => {
    if (value === null || typeof value !== 'object' || depth > 3) return value
    if (Array.isArray(value)) {
      if (value.length < 16) value.forEach(item => prune(item, depth + 1))
      return value
    }
    for (const key of AD_KEYS) {
      if (hasOwn.call(value, key)) delete value[key]
    }
    if (hasOwn.call(value, 'playerResponse')) prune(value.playerResponse, depth + 1)
    return value
  }

  // Ответы плеера при переходах внутри сайта.
  const originalParse = JSON.parse
  JSON.parse = function parse(...args) {
    const result = originalParse.apply(this, args)
    try { prune(result) } catch { /* ignore */ }
    return result
  }
  const originalJson = Response.prototype.json
  Response.prototype.json = function json(...args) {
    return originalJson.apply(this, args).then((result) => {
      try { prune(result) } catch { /* ignore */ }
      return result
    })
  }

  // Ответ плеера, встроенный в HTML страницы.
  for (const name of ['ytInitialPlayerResponse', 'playerResponse']) {
    let stored
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => stored,
        set: (value) => { stored = prune(value) },
      })
    } catch { /* ignore */ }
  }

  // Если реклама всё же запустилась — проматываем и жмём «Пропустить».
  let adState = null
  setInterval(() => {
    const player = document.getElementById('movie_player')
    const video = player?.querySelector('video')
    const adShowing = Boolean(player?.classList.contains('ad-showing'))

    if (adShowing && video) {
      if (adState === null) adState = { muted: video.muted, rate: video.playbackRate }
      video.muted = true
      if (Number.isFinite(video.duration) && video.duration > 0) {
        video.currentTime = video.duration
      }
      for (const button of document.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button')) {
        button.click()
      }
    } else if (adState !== null && video) {
      video.muted = adState.muted
      video.playbackRate = adState.rate
      adState = null
      toast(t.adSkipped)
    }

    // Окно «Блокировщики рекламы запрещены»: убираем и продолжаем видео.
    const enforcement = document.querySelector('ytd-enforcement-message-view-model')
    if (enforcement) {
      enforcement.closest('tp-yt-paper-dialog')?.remove()
      enforcement.remove()
      document.querySelector('tp-yt-iron-overlay-backdrop')?.remove()
      if (video?.paused) video.play().catch(() => {})
    }
  }, 250)

  // Только карточки, которые целиком состоят из рекламы. Секции результатов поиска
  // (ytd-item-section-renderer) не трогаем: в них вместе с рекламой лежат обычные
  // ролики — сама реклама в них скрыта через CSS.
  // Рекламные карточки в ленте прячем целиком (вместо CSS :has(), который
  // заставляет браузер пересчитывать стили всей страницы при каждом изменении).
  const AD_CARDS = [
    ['ytd-rich-item-renderer', 'ytd-ad-slot-renderer'],
    ['ytd-rich-section-renderer', 'ytd-statement-banner-renderer, ytd-brand-video-shelf-renderer, ytd-ad-slot-renderer'],
  ]
  setInterval(() => {
    for (const [card, inner] of AD_CARDS) {
      for (const node of document.querySelectorAll(`${card}:not(.greentube-ad-hidden) :is(${inner})`)) {
        node.closest(card)?.classList.add('greentube-ad-hidden')
      }
    }
  }, 1000)
}

// ---------------------------------------------------------------------------
// 2. SponsorBlock: пропуск спонсорских вставок
// ---------------------------------------------------------------------------

const sponsor = { videoId: null, segments: [], skipped: new Set(), loading: null }

function loadSegments(videoId) {
  if (sponsor.videoId === videoId) return
  sponsor.videoId = videoId
  sponsor.segments = []
  sponsor.skipped = new Set()
  const request = api.getSegments(videoId).then((segments) => {
    if (sponsor.videoId === videoId && Array.isArray(segments)) {
      sponsor.segments = segments.sort((a, b) => a.start - b.start)
    }
  }).catch(() => {})
  sponsor.loading = request
}

if (config.sponsorBlock && api) {
  // timeupdate не всплывает, но ловится на фазе перехвата.
  document.addEventListener('timeupdate', (event) => {
    const video = event.target
    if (!(video instanceof HTMLVideoElement) || video !== mainVideo()) return
    if (document.getElementById('movie_player')?.classList.contains('ad-showing')) return

    const videoId = currentVideoId()
    if (!videoId) return
    if (sponsor.videoId !== videoId) {
      loadSegments(videoId)
      return
    }

    const time = video.currentTime
    sponsor.segments.forEach((segment, index) => {
      if (!sponsor.skipped.has(index) && time >= segment.start && time < segment.end - 0.3) {
        sponsor.skipped.add(index)
        video.currentTime = segment.end
        toast(t.skipped(segment.category))
      }
    })
  }, true)
}

// ---------------------------------------------------------------------------
// 3. Return YouTube Dislike: счётчик дизлайков
// ---------------------------------------------------------------------------

const dislikes = { videoId: null, count: null }
const compact = new Intl.NumberFormat(config.lang === 'ru' ? 'ru-RU' : 'en-US', { notation: 'compact', maximumFractionDigits: 1 })

function findDislikeButton() {
  return document.querySelector('ytd-watch-metadata dislike-button-view-model button')
    ?? document.querySelector('#segmented-dislike-button button')
    ?? document.querySelector('dislike-button-view-model button')
}

function renderDislikes() {
  if (dislikes.count === null || dislikes.videoId !== currentVideoId()) return
  const button = findDislikeButton()
  if (!button) return
  const text = compact.format(dislikes.count)
  if (button.dataset.greentubeDislikes === `${dislikes.videoId}:${text}`) return

  let label = button.querySelector('.yt-spec-button-shape-next__button-text-content')
  if (!label) {
    label = el('div', 'yt-spec-button-shape-next__button-text-content')
    button.appendChild(label)
  }
  label.textContent = text
  button.classList.remove('yt-spec-button-shape-next--icon-button')
  button.classList.add('yt-spec-button-shape-next--icon-leading')
  button.dataset.greentubeDislikes = `${dislikes.videoId}:${text}`
}

function loadDislikes(videoId) {
  if (dislikes.videoId === videoId) return
  dislikes.videoId = videoId
  dislikes.count = null
  api.getDislikes(videoId).then((count) => {
    if (dislikes.videoId === videoId && typeof count === 'number') {
      dislikes.count = count
      renderDislikes()
    }
  }).catch(() => {})
}

// ---------------------------------------------------------------------------
// 4. Кнопка «Скачать»
// ---------------------------------------------------------------------------

const DOWNLOAD_OPTIONS = [
  ...[['2160', '2160p (4K)'], ['1440', '1440p'], ['1080', '1080p'], ['720', '720p'], ['480', '480p']]
    .map(([height, quality]) => ({ label: t.video(quality), payload: { kind: 'video', maxHeight: Number(height) } })),
  null,
  { label: t.audio('MP3'), payload: { kind: 'audio', audioFormat: 'mp3' } },
  { label: t.audio('M4A'), payload: { kind: 'audio', audioFormat: 'm4a' } },
]

function svgDownloadIcon() {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '24')
  svg.setAttribute('height', '24')
  svg.setAttribute('fill', 'currentColor')
  svg.style.display = 'block'
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', 'M17 18v1H6v-1h11zm-.5-6.6-.7-.7-3.8 3.7V4h-1v10.4l-3.8-3.8-.7.7 5 5 5-4.9z')
  svg.appendChild(path)
  return svg
}

function videoTitle() {
  return document.querySelector('ytd-watch-metadata h1')?.textContent?.trim()
    || document.title.replace(/ - YouTube$/, '')
}

/** Меню → его кнопка: когда YouTube перерисует панель, лишние меню убираем. */
const menuOwners = new WeakMap()

function createDownloadButton() {
  const wrap = el('div', 'greentube-download')
  Object.assign(wrap.style, { position: 'relative', display: 'inline-flex', marginLeft: '8px' })

  const button = el('button', 'yt-spec-button-shape-next yt-spec-button-shape-next--tonal yt-spec-button-shape-next--mono yt-spec-button-shape-next--size-m yt-spec-button-shape-next--icon-leading')
  button.type = 'button'
  button.title = t.download
  const icon = el('div', 'yt-spec-button-shape-next__icon')
  icon.appendChild(svgDownloadIcon())
  button.append(icon, el('div', 'yt-spec-button-shape-next__button-text-content', t.download))

  const menu = el('div', 'greentube-download-menu')
  Object.assign(menu.style, {
    display: 'none', position: 'fixed', zIndex: '2147483646',
    minWidth: '230px', padding: '8px 0', borderRadius: '12px',
    background: 'var(--yt-spec-menu-background, #282828)', color: 'var(--yt-spec-text-primary, #f1f1f1)',
    boxShadow: '0 4px 32px rgba(0,0,0,.35)', font: '400 14px/20px Roboto, -apple-system, Arial, sans-serif',
  })

  for (const option of DOWNLOAD_OPTIONS) {
    if (option === null) {
      const divider = el('div')
      Object.assign(divider.style, { height: '1px', margin: '8px 0', background: 'var(--yt-spec-10-percent-layer, rgba(255,255,255,.1))' })
      menu.appendChild(divider)
      continue
    }
    const item = el('div', 'greentube-download-item', option.label)
    item.setAttribute('role', 'menuitem')
    Object.assign(item.style, { padding: '8px 16px', cursor: 'pointer', whiteSpace: 'nowrap' })
    item.addEventListener('mouseenter', () => { item.style.background = 'var(--yt-spec-10-percent-layer, rgba(255,255,255,.1))' })
    item.addEventListener('mouseleave', () => { item.style.background = '' })
    item.addEventListener('click', (event) => {
      event.stopPropagation()
      menu.style.display = 'none'
      const videoId = currentVideoId()
      if (!videoId) return
      api.download({ videoId, title: videoTitle(), ...option.payload })
        .then(ok => toast(ok ? t.started : t.notStarted))
        .catch(() => toast(t.notStarted))
    })
    menu.appendChild(item)
  }

  // Меню живёт прямо в <body>: внутри панели кнопок YouTube его обрезает overflow.
  const openMenu = () => {
    if (!menu.isConnected) document.body.appendChild(menu)
    const rect = button.getBoundingClientRect()
    menu.style.display = 'block'
    const width = menu.offsetWidth
    const height = menu.offsetHeight
    menu.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`
    menu.style.top = rect.bottom + 6 + height > window.innerHeight
      ? `${Math.max(8, rect.top - 6 - height)}px`
      : `${rect.bottom + 6}px`
  }
  const closeMenu = () => { menu.style.display = 'none' }
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (menu.style.display === 'none') openMenu()
    else closeMenu()
  })
  document.addEventListener('click', (event) => {
    if (!wrap.contains(event.target) && !menu.contains(event.target)) closeMenu()
  }, true)
  window.addEventListener('scroll', closeMenu, { passive: true })
  window.addEventListener('resize', closeMenu)
  document.addEventListener('yt-navigate-start', closeMenu)
  menuOwners.set(menu, wrap)

  wrap.append(button)
  return wrap
}

function renderDownloadButton() {
  for (const menu of document.querySelectorAll('body > .greentube-download-menu')) {
    if (!menuOwners.get(menu)?.isConnected) menu.remove()
  }
  const container = document.querySelector('ytd-watch-metadata #top-level-buttons-computed')
    ?? document.querySelector('#top-level-buttons-computed')
  if (container && !container.querySelector('.greentube-download')) {
    container.appendChild(createDownloadButton())
  }
}

// Ход скачивания приходит из приложения — показываем прямо на странице
// (уведомления macOS для нового приложения бывают выключены).
api?.onDownloadStatus?.((status) => {
  if (!status || typeof status !== 'object') return
  if (status.state === 'progress') toast(t.progress(status.title, Math.round(status.percent)))
  else if (status.state === 'done') toast(t.done(status.file || status.title), { ms: 6000 })
  else if (status.state === 'error') toast(t.failed(status.message), { error: true, ms: 12000 })
})

// ---------------------------------------------------------------------------
// Цикл: YouTube — одностраничное приложение и постоянно перерисовывает блоки,
// поэтому раз в полсекунды проверяем, что наши элементы на месте.
// ---------------------------------------------------------------------------

function tick() {
  const videoId = currentVideoId()
  if (!videoId || !api) return

  if (config.sponsorBlock) loadSegments(videoId)
  if (isWatchPage()) {
    if (config.dislikes) {
      loadDislikes(videoId)
      renderDislikes()
    }
    if (config.downloadButton) renderDownloadButton()
  }
}

document.addEventListener('yt-navigate-finish', tick)
setInterval(tick, 500)
