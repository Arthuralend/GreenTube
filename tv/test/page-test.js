'use strict'
// Проверка patches.js и site.js для ТВ в обычном Chromium: реклама, SponsorBlock, команды пульта.
// Использование: node page-test.js <clip.webm>
const { chromium } = require('playwright')
const { spawn } = require('node:child_process')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const source = ['../core/src/main/assets/patches.js', '../app/src/main/assets/site.js']
  .map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n')
const sleep = ms => new Promise(r => setTimeout(r, ms))

;(async () => {
  const server = spawn('node', [path.join(__dirname, 'server.js'), process.argv[2]])
  const port = await new Promise(r => server.stdout.once('data', d => r(String(d).trim())))
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
    page.on('pageerror', e => { throw e })
    await page.addInitScript(`window.messages = []; window.greentubeBridge = { postMessage: m => messages.push(m) };
      (function (config) {${source}\n})({ adblock: true, sponsorBlock: true, vp9: true, maxHeight: 1080 })`)
    await page.goto(`http://127.0.0.1:${port}/tv`)
    await sleep(1200)
    const messageTypes = () => page.evaluate(() => messages.map(m => { const { type } = JSON.parse(m); return type }))
    const command = (name, value) => page.evaluate(([n, v]) => window.__greentube.command(n, v), [name, value])
    const time = () => page.evaluate(() => document.querySelector('video').currentTime)

    const feeds = await page.evaluate(() => [feedJson, feedText].map(f => f.contents.sectionListRenderer.contents))
    for (const feed of feeds) {
      assert.deepEqual(feed.map(s => s.shelfRenderer.title), ['videos'])
      assert.deepEqual(feed[0].shelfRenderer.content.horizontalListRenderer.items, [{ tileRenderer: 1 }, { tileRenderer: 2 }])
    }
    assert.deepEqual(await page.evaluate(() => window.ytInitialPlayerResponse), { videoDetails: { title: 'x' } })
    assert.ok((await messageTypes()).includes('ready'))
    assert.equal(await page.evaluate(() => document.querySelector('meta[name=viewport]').content), 'width=1920')

    await command('open', 'abcdefghijk')
    await sleep(1500)
    assert.ok((await messageTypes()).includes('segments'))
    await page.evaluate(() => greentubeBridge.onmessage({ data: '{"type":"segments","videoId":"abcdefghijk","segments":[{"start":5,"end":20,"category":"sponsor"}]}' }))
    await command('seek', 5)
    await sleep(900)
    assert.ok(await time() >= 20, `сегмент не пропущен: ${await time()}`)
    assert.ok((await messageTypes()).includes('segmentSkipped'))

    await command('speed', 1.5)
    assert.equal(await page.evaluate(() => document.querySelector('video').playbackRate), 1.5)
    await command('toggle'); assert.equal(await page.evaluate(() => document.querySelector('video').paused), true)
    await command('seekPercent', 50); assert.ok(Math.abs(await time() - 30) < 1.5)

    await page.evaluate(() => document.querySelector('.html5-video-player').classList.add('ad-showing')); await sleep(400)
    assert.ok(await time() > 55)
    await page.evaluate(() => document.querySelector('.html5-video-player').classList.remove('ad-showing')); await sleep(400)
    assert.ok((await messageTypes()).includes('adSkipped'))

    // Тяжёлые форматы отклоняем, H.264 и звук остаются; если лёгкого нет, список не трогаем.
    const types = ['video/mp4; codecs="av01.0.08M.08"', 'video/webm; codecs="vp9"', 'video/mp4; codecs="avc1.640028"; width=3840; height=2160']
    assert.deepEqual(await page.evaluate(list => list.map(t => MediaSource.isTypeSupported(t)), types), [false, true, false])
    assert.equal((await page.evaluate(() => navigator.mediaCapabilities.decodingInfo({ type: 'media-source', video: { contentType: 'video/webm; codecs="vp9"', width: 3840, height: 2160, bitrate: 1e7, framerate: 30 } }))).supported, false)
    const formats = list => page.evaluate(f => JSON.parse(JSON.stringify({ streamingData: { adaptiveFormats: f } })).streamingData.adaptiveFormats.map(x => x.id), list)
    const video = (id, codec, width, height) => ({ id, mimeType: `video/mp4; codecs="${codec}"`, width, height })
    assert.deepEqual(await formats([video(1, 'av01.0', 1920, 1080), video(2, 'vp9', 3840, 2160), video(3, 'vp9', 1920, 1080), video(4, 'avc1', 1080, 1920), { id: 5, mimeType: 'audio/webm' }]), [3, 4, 5])
    assert.deepEqual(await formats([video(1, 'av01.0', 1920, 1080), { id: 5, mimeType: 'audio/webm' }]), [1, 5])
    assert.equal(await page.evaluate(() => devicePixelRatio), 1)
    // Приоритет H.264: VP9 уходит, если есть H.264 от 720p; иначе остаётся.
    const vp9 = () => page.evaluate(() => MediaSource.isTypeSupported('video/webm; codecs="vp9"'))
    await command('config', { h264: true }); assert.equal(await vp9(), false)
    assert.deepEqual(await formats([video(1, 'vp9', 1920, 1080), video(2, 'avc1', 1920, 1080), video(3, 'avc1', 640, 360), { id: 5, mimeType: 'audio/webm' }]), [2, 3, 5])
    assert.deepEqual(await formats([video(1, 'vp9', 1920, 1080), video(3, 'avc1', 640, 360)]), [1, 3]); assert.equal(await vp9(), true)
    assert.deepEqual(await formats([video(1, 'vp9', 640, 360), video(3, 'avc1', 640, 360)]), [3]); assert.equal(await vp9(), false)
    await command('config', { h264: false })
    // 1080p облегчённое: 60 кадров/с только до 720p; затем предел 720p для всего.
    const list = [{ ...video(1, 'avc1', 1920, 1080), fps: 60 }, { ...video(2, 'avc1', 1920, 1080), fps: 30 }, { ...video(3, 'avc1', 1280, 720), fps: 60 }]
    await command('config', { smoothHeight: 720 }); assert.deepEqual(await formats(list), [2, 3])
    await command('config', { maxHeight: 720 }); assert.deepEqual(await formats(list), [3])
    assert.ok(Math.abs(await page.evaluate(() => devicePixelRatio) - 2 / 3) < 0.01)
    // YouTube всё равно включил 1080p — просим плеер вернуться к 720p; о потере кадров сообщаем.
    await command('config', { maxHeight: 1080, smoothHeight: 1080 })
    await page.evaluate(() => {
      const v = document.querySelector('video'); let n = 0; v.loop = true; v.play()
      Object.defineProperty(v, 'videoWidth', { get: () => 1920 }); Object.defineProperty(v, 'videoHeight', { get: () => 1080 })
      v.getVideoPlaybackQuality = () => { n += 300; return { totalVideoFrames: n, droppedVideoFrames: n / 5 } }
      document.querySelector('.html5-video-player').setPlaybackQualityRange = (...range) => { window.range = range }
    })
    await command('speed', 1); await command('play')
    await sleep(41_000); assert.ok((await messageTypes()).includes('tooHeavy'))
    assert.equal(await page.evaluate(() => window.range), undefined)
    await command('config', { maxHeight: 720 }); await sleep(10_500)
    assert.deepEqual(await page.evaluate(() => window.range), ['tiny', 'hd720'])

    await page.evaluate(() => { window._yttv = { a: { instance: { resolveCommand: c => { window.resolved = c } } } } })
    await command('search', 'котики'); assert.deepEqual(await page.evaluate(() => resolved), { searchEndpoint: { query: 'котики' } })
    await page.evaluate(() => window.close()); assert.ok((await messageTypes()).includes('exit'))
    console.log('ТВ: OK')
  } finally {
    await browser.close(); server.kill()
  }
})().catch((e) => { console.error(e); process.exit(1) })
