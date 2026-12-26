'use strict'
// Проверка patches.js и site.js для телефона в обычном Chromium.
// Использование: node page-test.js <clip.webm>
const { chromium } = require('playwright')
const { spawn } = require('node:child_process')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const source = ['../../tv/core/src/main/assets/patches.js', '../src/main/assets/site.js']
  .map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n')
const sleep = ms => new Promise(r => setTimeout(r, ms))

;(async () => {
  const server = spawn('node', [path.join(__dirname, '../../tv/test/server.js'), process.argv[2]])
  const port = await new Promise(r => server.stdout.once('data', d => r(String(d).trim())))
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
  try {
    const page = await browser.newPage({ viewport: { width: 412, height: 800 } })
    page.on('pageerror', e => { throw e })
    await page.addInitScript(`window.messages = []; window.greentubeBridge = { postMessage: m => messages.push(m) };
      (function (config) {${source}\n})({ adblock: true, sponsorBlock: true })`)
    const messages = () => page.evaluate(() => messages.map(m => JSON.parse(m)))
    const command = (name, value) => page.evaluate(([n, v]) => window.__greentube.command(n, v), [name, value])

    await page.goto(`http://127.0.0.1:${port}/`)
    await sleep(1300)
    assert.deepEqual((await page.evaluate(() => feedJson)).contents.sectionListRenderer.contents.length, 1)
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('ad-slot-renderer')).display), 'none')
    assert.equal((await messages()).find(m => m.type === 'state').videoId, null)

    for (const [url, id] of [['/shorts/abcdefghijk', 'abcdefghijk'], ['/watch?v=abcdefghijk', 'abcdefghijk']]) {
      await page.evaluate(u => history.pushState({}, '', u), url); await sleep(600)
      assert.equal((await messages()).filter(m => m.type === 'state').at(-1).videoId, id, url)
    }

    await page.goto(`http://127.0.0.1:${port}/watch?v=abcdefghijk`)
    await sleep(1500)
    const state = (await messages()).filter(m => m.type === 'state').at(-1)
    assert.deepEqual([state.title, state.playing, state.duration, state.width, state.height], ['Тестовое видео', true, 60, 640, 360])
    assert.deepEqual(await page.evaluate(() => window.ytInitialPlayerResponse), { videoDetails: { title: 'x' } })

    // Сайту сообщают, что его не видно, — видео продолжает играть.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
    assert.deepEqual(await page.evaluate(() => [document.hidden, document.visibilityState, document.querySelector('video').paused]), [false, 'visible', false])

    // Картинка в картинке: видео занимает всё окно, остальное скрыто, потом всё возвращается.
    const box = () => page.evaluate(() => { const r = document.querySelector('video').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round) })
    const before = await box()
    await page.setViewportSize({ width: 320, height: 180 })
    await command('pip', true); assert.deepEqual(await box(), [0, 0, 320, 180])
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('a')).visibility), 'hidden')
    await page.setViewportSize({ width: 412, height: 800 })
    await command('pip', false); assert.deepEqual(await box(), before)

    await command('seekTo', 40); assert.ok(await page.evaluate(() => document.querySelector('video').currentTime) >= 40)
    await sleep(700); assert.ok((await messages()).filter(m => m.type === 'state').at(-1).time >= 40)
    await command('previous'); assert.ok(await page.evaluate(() => document.querySelector('video').currentTime) < 2)
    console.log('Телефон: OK')
  } finally {
    await browser.close(); server.kill()
  }
})().catch((e) => { console.error(e); process.exit(1) })
