'use strict'
// Диагностика GreenTube на настоящем Mac (GitHub Actions) с настоящим YouTube:
// поиск, переходы, скачивание. Запуск: node desktop/test/diag-mac.js <GreenTube.app>
const { _electron: electron } = require('playwright')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const appPath = path.resolve(process.argv[2])
const exe = path.join(appPath, 'Contents/MacOS/GreenTube')
const bin = path.join(appPath, 'Contents/Resources/bin')
const out = path.resolve(process.argv[3] || 'diag')
fs.mkdirSync(out, { recursive: true })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const section = name => console.log(`\n========== ${name} ==========`)
const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 240000 })
  console.log(`$ ${path.basename(cmd)} ${args.join(' ')}\nexit=${r.status} signal=${r.signal} error=${r.error ?? ''}`)
  console.log((r.stdout || '').slice(-6000)); console.log((r.stderr || '').slice(-8000))
}

;(async () => {
  section('binaries')
  run('/usr/bin/file', [path.join(bin, 'yt-dlp'), path.join(bin, 'ffmpeg'), exe])
  run('/usr/bin/codesign', ['-dv', path.join(bin, 'ffmpeg')])
  run(path.join(bin, 'ffmpeg'), ['-hide_banner', '-version'])
  run(exe, ['--version'], { ELECTRON_RUN_AS_NODE: '1' })
  run(exe, ['-e', 'console.log("node ok", process.version)'], { ELECTRON_RUN_AS_NODE: '1' })

  section('yt-dlp direct')
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'gtdl-'))
  run(path.join(bin, 'yt-dlp'), ['-v', '--no-playlist', '--js-runtimes', `node:${exe}`, '--ffmpeg-location', path.join(bin, 'ffmpeg'),
    '-f', 'bv*+ba/b', '-S', 'res:360,vcodec:h264,acodec:aac', '--merge-output-format', 'mp4', '-P', dl,
    '--', 'https://www.youtube.com/watch?v=jNQXAC9IVRw'], { ELECTRON_RUN_AS_NODE: '1' })
  console.log('files:', fs.readdirSync(dl))

  section('app')
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gthome-'))
  const app = await electron.launch({ executablePath: exe, env: { ...process.env, HOME: home }, timeout: 60000 })
  app.process().stderr.on('data', d => process.stdout.write('[app] ' + d))
  await app.evaluate(({ app: a, webContents }) => {
    global.navlog = []
    const t0 = Date.now()
    const hook = (wc) => {
      for (const ev of ['did-start-navigation', 'did-navigate', 'did-navigate-in-page', 'did-fail-load', 'did-finish-load', 'did-start-loading']) {
        wc.on(ev, (...args) => {
          const d = args[0] && args[0].url !== undefined ? [args[0].url, 'main=' + args[0].isMainFrame, 'same=' + args[0].isSameDocument] : args.slice(1).filter(x => typeof x !== 'object')
          global.navlog.push(`${((Date.now() - t0) / 1000).toFixed(1)}s wc${wc.id} ${ev} ${JSON.stringify(d).slice(0, 250)}`)
        })
      }
    }
    webContents.getAllWebContents().forEach(hook)
    a.on('web-contents-created', (_e, wc) => hook(wc))
  })
  const find = async (pred, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { for (const w of app.windows()) if (pred(w.url())) return w; await sleep(500) } return null }
  const page = await find(u => u.includes('youtube.com'))
  if (!page) { console.log('no youtube page', app.windows().map(w => w.url())) } else {
    page.on('console', m => { if (/GreenTube|error/i.test(m.text())) console.log('[console]', m.type(), m.text().slice(0, 300)) })
    await page.waitForLoadState('load').catch(() => {})
    await sleep(6000)
    await page.screenshot({ path: path.join(out, '1-home.png') })
    console.log('url', page.url(), 'title', await page.title())
    const navDump = async (label) => { const log = await app.evaluate(() => global.navlog.splice(0)); console.log(`--- nav log (${label}) ---\n` + log.join('\n')) }
    await navDump('startup')

    section('search')
    const box = page.locator('input[name="search_query"]:visible, yt-searchbox input:visible, input#search:visible').first()
    await box.click({ timeout: 15000 }).catch(e => console.log('search click failed', e.message))
    await page.keyboard.type('lofi hip hop', { delay: 180 })
    await sleep(1500)
    await page.screenshot({ path: path.join(out, '2-typed.png') })
    const sample = () => page.evaluate(() => {
      const titles = [...document.querySelectorAll('ytd-search ytd-video-renderer #video-title, ytd-search yt-lockup-view-model h3, ytd-browse ytd-rich-item-renderer #video-title, ytd-browse yt-lockup-view-model h3')]
        .filter(n => n.offsetParent !== null).slice(0, 2).map(n => n.textContent.trim().slice(0, 40))
      const active = document.querySelector('ytd-page-manager > :not([hidden])')?.tagName
      const hidden = document.querySelectorAll('.greentube-ad-hidden').length
      return `hidden=${hidden} ${location.pathname}${location.search} box="${document.querySelector('input[name=search_query], yt-searchbox input')?.value}" page=${active} origin=${performance.timeOrigin} spinner=${!!document.querySelector('yt-page-navigation-progress:not([hidden])')} n=${document.querySelectorAll('ytd-search ytd-video-renderer, ytd-search yt-lockup-view-model').length} ${JSON.stringify(titles)}`
    }).catch(e => 'ERR ' + e.message)
    const watchScreen = async (label, ms) => {
      let last = ''
      const t0 = Date.now()
      while (Date.now() - t0 < ms) {
        const s = await sample()
        if (s !== last) { console.log(`[${label} +${Date.now() - t0}ms] ${s}`); last = s }
        await sleep(250)
      }
    }
    await page.keyboard.press('Enter')
    await watchScreen('enter-1', 9000)
    await page.screenshot({ path: path.join(out, '3-results.png') })
    await navDump('search 1')
    // Второй поиск со страницы результатов (по-русски, как у пользователя).
    await box.click({ timeout: 5000 }).catch(() => {})
    await page.keyboard.press('Meta+A')
    await page.keyboard.type('котики смешные', { delay: 150 })
    await sleep(800)
    await page.keyboard.press('Enter')
    await watchScreen('enter-2', 9000)
    await navDump('search 2')
    // Третий — выбор подсказки стрелкой.
    await box.click({ timeout: 5000 }).catch(() => {})
    await page.keyboard.press('Meta+A')
    await page.keyboard.type('музыка', { delay: 150 })
    await sleep(1500)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await watchScreen('enter-3', 9000)
    await navDump('search 3')

    section('download')
    await page.goto('https://www.youtube.com/watch?v=jNQXAC9IVRw').catch(e => console.log('goto', e.message))
    await sleep(8000)
    await navDump('watch')
    console.log('download buttons:', await page.locator('.greentube-download').count(), 'api:', await page.evaluate(() => typeof window.greentube?.download))
    await page.screenshot({ path: path.join(out, '4-watch.png') })
    try {
      await page.click('.greentube-download button', { timeout: 10000 })
      await sleep(500)
      await page.screenshot({ path: path.join(out, '5-menu.png') })
      await page.locator('.greentube-download-item', { hasText: 'M4A' }).click({ timeout: 5000 })
    } catch (e) { console.log('click failed', e.message) }
    const toasts = new Set()
    for (let i = 0; i < 90; i++) {
      const t = await page.evaluate(() => document.querySelector('.greentube-toast')?.textContent).catch(() => null)
      if (t && !toasts.has(t)) { toasts.add(t); console.log('toast:', t) }
      if (t && /Скачано|Downloaded|Не удалось|failed/.test(t)) break
      await sleep(2000)
    }
    await page.screenshot({ path: path.join(out, '6-after-download.png') })
  }
  const logFile = path.join(home, 'Library/Application Support/GreenTube/logs/downloads.log')
  console.log('downloads.log:\n' + (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '(none)'))
  const dlDir = path.join(home, 'Downloads/GreenTube')
  console.log('Downloads/GreenTube:', fs.existsSync(dlDir) ? fs.readdirSync(dlDir) : '(none)')
  await app.close().catch(() => {})
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })
