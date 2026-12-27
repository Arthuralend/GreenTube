'use strict'
// Заглушка вместо youtube.com/tv, мобильного сайта, SponsorBlock и Return YouTube Dislike для тестов.
// Использование: node server.js <clip.webm> [порт]
const http = require('node:http')
const fs = require('node:fs')

const clip = fs.readFileSync(process.argv[2])
const FEED = JSON.stringify({ contents: { sectionListRenderer: { contents: [
  { adSlotRenderer: { id: 'big-ad' } },
  { shelfRenderer: { title: 'only ads', content: { horizontalListRenderer: { items: [{ adSlotRenderer: {} }] } } } },
  { shelfRenderer: { title: 'videos', content: { horizontalListRenderer: { items: [{ tileRenderer: 1 }, { adSlotRenderer: {} }, { tileRenderer: 2 }] } } } },
  { richItemRenderer: { content: { adSlotRenderer: {} } } },
] } } })

const TV = `<!doctype html><html><head><title>YouTube TV</title><style>
body{margin:0;background:#0f0f0f;color:#fff;font:40px sans-serif}#log{padding:40px}video{position:fixed;inset:0;width:100%;height:100%;background:#000}
</style></head><body><div id="log"></div><div id="root"></div><script>
var inlineOk
window.ytInitialPlayerResponse = { adPlacements: [1], videoDetails: { title: 'x' } }
window.keys = []
addEventListener('keydown', e => { keys.push(e.keyCode); draw() })
for (let i = 0; i < 80; i++) document.getElementById('root').appendChild(document.createElement('i'))
function draw() { document.getElementById('log').textContent = 'keys ' + keys.slice(-8).join(' ') + ' | ' + innerWidth + 'x' + innerHeight + ' | ' + location.hash }
function route() {
  document.querySelector('.html5-video-player')?.remove()
  const m = /v=([\\w-]{11})/.exec(location.hash)
  if (m) {
    const p = document.createElement('div'); p.className = 'html5-video-player'
    p.getVideoData = () => ({ video_id: m[1], title: 'Тестовое видео' })
    const v = document.createElement('video'); v.src = '/clip.webm'; v.muted = true; v.autoplay = true
    p.append(v); document.body.append(p)
  }
  draw()
}
addEventListener('hashchange', route); route()
// Что WebView отвечает сам (во фрейме патчей нет) и что видит YouTube.
const frame = document.body.appendChild(document.createElement('iframe')); frame.style.display = 'none'
const AV1 = 'video/mp4; codecs="av01.0.08M.08"'
fetch('/report?' + new URLSearchParams({ text: 'AV1 у WebView: ' + frame.contentWindow.MediaSource.isTypeSupported(AV1) + ', после патча: ' + MediaSource.isTypeSupported(AV1) +
  '; плотность у WebView: ' + frame.contentWindow.devicePixelRatio + ', после патча: ' + devicePixelRatio + '; страница ' + innerWidth + 'x' + innerHeight }))
// Лента с обложками, которая едет, как при листании пультом.
function scrollTest() {
  const wall = document.body.appendChild(document.createElement('div'))
  wall.style.cssText = 'position:fixed;top:0;left:0;width:9000px;display:flex;flex-wrap:wrap;background:#0f0f0f'
  for (let i = 0; i < 120; i++) {
    const card = wall.appendChild(document.createElement('div'))
    card.style.cssText = 'width:420px;height:330px;margin:12px;border-radius:24px;box-shadow:0 8px 40px #000;font-size:28px;background:linear-gradient(' + i * 37 + 'deg,hsl(' + i * 40 + ',70%,45%),hsl(' + (i * 40 + 90) + ',70%,25%))'
    card.textContent = 'Название ролика номер ' + i
  }
  let frames = 0, start = performance.now(), last = start, gap = 0
  requestAnimationFrame(function step(now) {
    frames++; gap = Math.max(gap, now - last); last = now
    wall.style.transform = 'translate(' + -((now - start) * 0.9 % 5000) + 'px,' + -((now - start) * 0.2 % 1500) + 'px)'
    if (now - start < 8000) return requestAnimationFrame(step)
    wall.remove()
    fetch('/report?' + new URLSearchParams({ text: 'видно ' + Math.round(visualViewport.width) + 'x' + Math.round(visualViewport.height) + ', листание: ' + (frames * 1000 / (now - start)).toFixed(1) + ' кадров/с, перерыв до ' + Math.round(gap) + ' мс' }))
  })
}
if (!location.hash) setTimeout(scrollTest, 3000)
fetch('/feed').then(r => r.json()).then(j => { window.feedJson = j })
fetch('/feed').then(r => r.text()).then(t => { window.feedText = JSON.parse(t) })
</script></body></html>`

// Мобильный сайт. Как и настоящий, ставит видео на паузу, когда узнаёт, что его не видно.
const MOBILE = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>YouTube</title><style>
body{margin:0;font:18px sans-serif;background:#fff;color:#111}@media(prefers-color-scheme:dark){body{background:#0f0f0f;color:#fff}}
#box{transform:translateZ(0);overflow:hidden}video{width:100%;height:56vw;background:#000}a,#full{display:block;padding:40px 16px}
</style></head><body><div id="box"></div><div id="full">Fullscreen</div><a href="/watch?v=abcdefghijk">Video link</a><ad-slot-renderer>AD</ad-slot-renderer>
<div id="root"></div><script>
window.ytInitialPlayerResponse = { adPlacements: [1], videoDetails: { title: 'x' } }
for (let i = 0; i < 80; i++) document.getElementById('root').appendChild(document.createElement('i'))
const m = /v=([\\w-]{11})/.exec(location.search)
if (m) {
  const p = document.createElement('div'); p.id = 'movie_player'; p.className = 'html5-video-player'
  p.getVideoData = () => ({ video_id: m[1], title: 'Тестовое видео' })
  const v = document.createElement('video'); v.src = '/clip.webm'; v.autoplay = true; v.loop = true; v.playsInline = true
  p.append(v); document.getElementById('box').append(p)
  document.addEventListener('visibilitychange', () => { if (document.hidden) v.pause() })
  document.getElementById('full').onclick = () => p.requestFullscreen()
  // Страница YouTube тяжёлая: при каждом изменении размера окна перевёрстываются тысячи элементов.
  const feed = document.createElement('div')
  for (let i = 0; i < 4000; i++) {
    const card = feed.appendChild(document.createElement('div'))
    card.style.cssText = 'display:inline-flex;width:48%;margin:1%'
    for (const word of ['Название', 'ролика', String(i)]) card.appendChild(document.createElement('span')).textContent = word
  }
  document.body.append(feed)
  // Плавность: сколько кадров показано, самый долгий перерыв между ними и сколько раз менялся размер.
  let frames = 0, gap = 0, last = 0, resizes = 0, from = 0
  const reset = () => { frames = 0; gap = 0; last = 0; resizes = 0; from = performance.now() }
  const onFrame = now => { frames++; if (last) gap = Math.max(gap, now - last); last = now; v.requestVideoFrameCallback(onFrame) }
  v.requestVideoFrameCallback(onFrame); addEventListener('resize', () => resizes++); reset()
  setInterval(async () => {
    const { mark } = await (await fetch('/mark')).json()
    if (mark !== window.mark) { window.mark = mark; if (mark) reset() }
    const seconds = (performance.now() - from) / 1000
    fetch('/smooth?' + new URLSearchParams({ mark: window.mark, text: (frames / seconds).toFixed(1) + ' кадров/с, перерыв до ' + Math.round(gap) + ' мс, изменений размера ' + resizes }))
  }, 500)
  setInterval(() => fetch('/beat?t=' + v.currentTime.toFixed(2) + '&p=' + (v.paused ? 1 : 0)), 1000)
}
fetch('/feed').then(r => r.json()).then(j => { window.feedJson = j })
</script></body></html>`
let beat = 'none'
let mark = ''
let reports = []
const smooth = {}

http.createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://x')
  const send = (type, body) => { res.setHeader('content-type', type); res.end(body) }
  if (pathname === '/tv') return send('text/html; charset=utf-8', TV)
  if (pathname === '/' || pathname === '/watch') return send('text/html; charset=utf-8', MOBILE)
  if (pathname === '/beat') { beat = `${searchParams.get('t')} ${searchParams.get('p') === '1' ? 'paused' : 'playing'}`; return send('text/plain', '') }
  if (pathname === '/mark') { if (searchParams.has('set')) mark = searchParams.get('set'); return send('application/json', JSON.stringify({ mark })) }
  if (pathname === '/smooth') { if (searchParams.has('text')) smooth[searchParams.get('mark')] = searchParams.get('text'); return send('text/plain; charset=utf-8', smooth[searchParams.get('mark')] ?? '') }
  if (pathname === '/report') { if (searchParams.has('text')) { reports.push(searchParams.get('text')); return send('text/plain', '') } const all = reports.join('\n'); reports = []; return send('text/plain; charset=utf-8', all) }
  if (pathname === '/last') return send('text/plain', beat)
  if (pathname === '/clip') return send('text/html; charset=utf-8', `<!doctype html><title>Clip ${searchParams.get('v')}</title><video src="/clip.webm"></video>`)
  if (pathname === '/feed') return send('application/json', FEED)
  if (pathname === '/votes') return send('application/json', JSON.stringify({ likes: 1234567, dislikes: 12345 }))
  if (pathname.startsWith('/api/skipSegments/')) return send('application/json', JSON.stringify([{ videoID: 'abcdefghijk', segments: [{ segment: [5, 20], category: 'sponsor', actionType: 'skip' }] }]))
  if (pathname === '/clip.webm') {
    res.setHeader('accept-ranges', 'bytes'); res.setHeader('content-type', 'video/webm')
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
    if (!m) { res.setHeader('content-length', clip.length); return res.end(req.method === 'HEAD' ? undefined : clip) }
    const from = +m[1]; const to = m[2] ? +m[2] : clip.length - 1
    res.statusCode = 206; res.setHeader('content-range', `bytes ${from}-${to}/${clip.length}`); res.setHeader('content-length', to - from + 1)
    return res.end(clip.subarray(from, to + 1))
  }
  res.statusCode = 404; res.end()
}).listen(Number(process.argv[3] || 0), function () { console.log(this.address().port) })
