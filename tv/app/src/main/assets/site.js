// Часть патчей, нужная только ТВ-версии YouTube (youtube.com/tv).

function isWatch() { return /^#\/watch\b/.test(location.hash) }
function currentVideoId() { return isWatch() ? /[?&]v=([\w-]{11})(?![\w-])/.exec(location.hash)?.[1] ?? null : null }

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

Object.assign(commands, {
  search: (query) => {
    try { if (resolveCommand({ searchEndpoint: { query } })) return } catch { /* запасной путь ниже */ }
    location.hash = `#/search?q=${encodeURIComponent(query)}`
  },
  open: (videoId) => { location.hash = `#/watch?v=${videoId}` },
})

// Пункт «Выйти» в самом YouTube закрывает окно — закрываем приложение.
window.close = () => post('exit')

// WebView на ТВ сообщает двойную плотность экрана, и YouTube считает экран 1080p экраном 4K:
// присылает видео вчетверо тяжелее, которое тут же приходится уменьшать обратно.
Object.defineProperty(window, 'devicePixelRatio', { get: () => (config.maxHeight || 1080) / 1080 })

// Интерфейс рассчитан на 1920×1080, а WebView на ТВ сообщает странице вдвое меньше.
function fixViewport() {
  if (!document.head) return
  const meta = document.querySelector('meta[name=viewport]') ?? document.head.appendChild(document.createElement('meta'))
  if (meta.content !== 'width=1920') { meta.name = 'viewport'; meta.content = 'width=1920' }
}
const headWatcher = new MutationObserver(() => { if (document.head) { fixViewport(); headWatcher.disconnect() } })
headWatcher.observe(document, { childList: true, subtree: true })
document.addEventListener('DOMContentLoaded', fixViewport)
