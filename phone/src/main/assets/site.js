// Часть патчей, нужная только мобильному сайту YouTube (m.youtube.com).

function currentVideoId() {
  return /^\/(?:shorts|live)\/([\w-]{11})(?![\w-])/.exec(location.pathname)?.[1]
    ?? (location.pathname === '/watch' ? /[?&]v=([\w-]{11})(?![\w-])/.exec(location.search)?.[1] ?? null : null)
}
function isWatch() { return currentVideoId() !== null }

Object.assign(commands, {
  next: () => player()?.nextVideo?.(),
  previous: () => {
    const video = mainVideo()
    // Как в любом плеере: сначала к началу, со второго нажатия — предыдущее видео.
    if (video && video.currentTime > 5) seekTo(0)
    else history.back()
  },
  seekTo: time => seekTo(time),
  pip: on => setPip(on),
})

// --- Звук в фоне -------------------------------------------------------------------

// Сайт ставит видео на паузу, когда узнаёт, что его не видно. Не сообщаем ему об этом.
Object.defineProperty(document, 'hidden', { get: () => false })
Object.defineProperty(document, 'visibilityState', { get: () => 'visible' })
for (const type of ['visibilitychange', 'webkitvisibilitychange', 'pagehide', 'freeze']) {
  for (const target of [window, document]) target.addEventListener(type, event => event.stopImmediatePropagation(), true)
}
// «Видео приостановлено. Продолжить?»: YouTube считает время с последнего касания.
setInterval(() => { if ('_lact' in window) window._lact = Date.now() }, 60_000)

// --- Картинка в картинке --------------------------------------------------------------

// В маленьком окне оставляем только само видео.
const style = document.createElement('style')
style.textContent = `
  html.greentube-pip, html.greentube-pip body { background: #000 !important; overflow: hidden !important }
  html.greentube-pip body * { visibility: hidden !important }
  html.greentube-pip .greentube-pip-parent { transform: none !important; filter: none !important; contain: none !important;
    clip-path: none !important; overflow: visible !important; will-change: auto !important; perspective: none !important; z-index: 2147483647 !important }
  html.greentube-pip video.greentube-pip-video { visibility: visible !important; position: fixed !important; inset: 0 !important;
    width: 100vw !important; height: 100vh !important; object-fit: contain !important; transform: none !important; margin: 0 !important }
`
// Рекламные карточки, которые сайт вставил не из ответов сервера. Только сами карточки, не секции с роликами.
const adStyle = document.createElement('style')
adStyle.textContent = `ytm-promoted-sparkles-web-renderer, ytm-promoted-sparkles-text-search-renderer, ytm-promoted-video-renderer,
  ytm-companion-ad-renderer, ad-slot-renderer, ytm-mealbar-promo-renderer { display: none !important }`

function installStyles() {
  if (!document.documentElement) return
  if (!style.isConnected) (document.head ?? document.documentElement).append(style)
  if (config.adblock && !adStyle.isConnected) (document.head ?? document.documentElement).append(adStyle)
  if (!config.adblock) adStyle.remove()
}
document.addEventListener('DOMContentLoaded', installStyles)
setInterval(installStyles, 1000)

function setPip(on) {
  installStyles()
  for (const node of document.querySelectorAll('.greentube-pip-parent')) node.classList.remove('greentube-pip-parent')
  const video = mainVideo()
  document.documentElement.classList.toggle('greentube-pip', Boolean(on && video))
  if (!on || !video) return
  video.classList.add('greentube-pip-video')
  for (let node = video.parentElement; node && node !== document.body; node = node.parentElement) node.classList.add('greentube-pip-parent')
}
