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

// В маленьком окне приложение не меняет размер страницы, а приближает её к видео.
// Для этого ему нужно знать, где видео: доли от ширины и высоты окна.
let lastRect = ''
setInterval(() => {
  const video = isWatch() ? mainVideo() : null
  if (!video?.videoWidth) return
  const box = video.getBoundingClientRect()
  if (!box.width || !box.height) return
  // Без чёрных полей, которые бывают внутри самого элемента.
  const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight)
  const width = video.videoWidth * scale
  const height = video.videoHeight * scale
  const rect = [
    (box.x + (box.width - width) / 2) / innerWidth, (box.y + (box.height - height) / 2) / innerHeight,
    width / innerWidth, height / innerHeight,
  ].map(value => Number(value.toFixed(4)))
  const text = rect.join()
  if (text !== lastRect) { lastRect = text; post('rect', { rect }) }
}, 300)

// --- Реклама ------------------------------------------------------------------------------

// Рекламные карточки, которые сайт вставил не из ответов сервера. Только сами карточки, не секции с роликами.
const adStyle = document.createElement('style')
adStyle.textContent = `ytm-promoted-sparkles-web-renderer, ytm-promoted-sparkles-text-search-renderer, ytm-promoted-video-renderer,
  ytm-companion-ad-renderer, ad-slot-renderer, ytm-mealbar-promo-renderer { display: none !important }`

function installStyles() {
  if (!document.documentElement) return
  if (config.adblock && !adStyle.isConnected) (document.head ?? document.documentElement).append(adStyle)
  if (!config.adblock) adStyle.remove()
}
document.addEventListener('DOMContentLoaded', installStyles)
setInterval(installStyles, 1000)
