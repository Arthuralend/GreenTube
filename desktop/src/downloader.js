// GreenTube: скачивание видео и аудио через встроенные yt-dlp и ffmpeg.
//
// Бинарники кладёт в приложение desktop/build-mac.sh (папка Resources/bin).
// yt-dlp при первом использовании копируется в папку данных приложения:
// там он может сам обновляться (`yt-dlp -U`), не трогая подписанный бандл.
// Движком JavaScript для yt-dlp служит сам Electron в режиме Node
// (ELECTRON_RUN_AS_NODE), отдельный Deno/Node не нужен.

'use strict'

const { spawn } = require('node:child_process')
const { existsSync } = require('node:fs')
const { appendFile, chmod, copyFile, mkdir, rm, stat, writeFile } = require('node:fs/promises')
const { basename, join } = require('node:path')
const { app, BaseWindow, Notification, shell } = require('electron')

const VIDEO_ID_REGEX = /^[\w-]{11}$/
const VIDEO_HEIGHTS = new Set([2160, 1440, 1080, 720, 480, 360])
const AUDIO_FORMATS = new Set(['mp3', 'm4a'])
const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000
const PROGRESS_PREFIX = 'GTPROGRESS '

const isRussian = () => app.getLocale().toLowerCase().startsWith('ru')
const tr = (ru, en) => (isRussian() ? ru : en)

/** @type {Map<string, number>} ключ загрузки → процент */
const activeDownloads = new Map()

/** @type {Promise<string> | null} */
let ytDlpReady = null

/** Куда сообщать о ходе скачивания (страница показывает это всплывашками). */
let statusListener = () => {}
/** Откуда брать cookies YouTube из сессии приложения. */
let cookieProvider = async () => []

function setStatusListener(fn) { statusListener = fn }
function setCookieProvider(fn) { cookieProvider = fn }

function emitStatus(status) {
  try { statusListener(status) } catch { /* ignore */ }
}

function logFile() {
  return join(app.getPath('userData'), 'logs', 'downloads.log')
}

async function log(text) {
  try {
    await mkdir(join(app.getPath('userData'), 'logs'), { recursive: true })
    await appendFile(logFile(), `[${new Date().toISOString()}] ${text}\n`)
  } catch { /* ignore */ }
}

/**
 * Cookies аккаунта из окна GreenTube в формате Netscape для yt-dlp: без них
 * YouTube часто отвечает «Sign in to confirm you're not a bot».
 * @param {Electron.Cookie[]} cookies
 */
function netscapeCookies(cookies) {
  const lines = ['# Netscape HTTP Cookie File']
  for (const c of cookies) {
    if (!c.domain || /[\t\n\r]/.test(c.name + c.value)) continue
    const domain = c.hostOnly ? c.domain.replace(/^\./, '') : (c.domain.startsWith('.') ? c.domain : `.${c.domain}`)
    const expires = c.session || !c.expirationDate ? 0 : Math.floor(c.expirationDate)
    lines.push([
      (c.httpOnly ? '#HttpOnly_' : '') + domain,
      domain.startsWith('.') ? 'TRUE' : 'FALSE',
      c.path || '/',
      c.secure ? 'TRUE' : 'FALSE',
      String(expires),
      c.name,
      c.value,
    ].join('\t'))
  }
  return lines.join('\n') + '\n'
}

/**
 * @typedef DownloadPayload
 * @property {string} videoId
 * @property {'video' | 'audio'} kind
 * @property {number} [maxHeight] для видео: 2160, 1440, 1080, 720, 480 или 360
 * @property {'mp3' | 'm4a'} [audioFormat] для аудио
 * @property {string} [title] название для уведомлений
 */

/**
 * Запускает скачивание. Проверку отправителя делает вызывающий код.
 * @param {DownloadPayload} payload
 * @returns {boolean} принята ли задача
 */
function startDownload(payload) {
  if (payload == null || typeof payload !== 'object') {
    return false
  }

  const { videoId, kind } = payload
  if (typeof videoId !== 'string' || !VIDEO_ID_REGEX.test(videoId)) {
    return false
  }

  let formatArgs
  if (kind === 'video') {
    const maxHeight = VIDEO_HEIGHTS.has(payload.maxHeight) ? payload.maxHeight : 1080
    formatArgs = [
      '-f', 'bv*+ba/b',
      // Предпочитаем H.264 + AAC: такие MP4 открываются в QuickTime и на iPhone.
      // Для 1440p/4K у YouTube есть только VP9/AV1 — их играют IINA и VLC.
      '-S', `res:${maxHeight},vcodec:h264,acodec:aac`,
      '--merge-output-format', 'mp4',
    ]
  } else if (kind === 'audio') {
    const audioFormat = AUDIO_FORMATS.has(payload.audioFormat) ? payload.audioFormat : 'mp3'
    formatArgs = [
      '-f', 'ba/b',
      '-x', '--audio-format', audioFormat, '--audio-quality', '0',
      '--embed-thumbnail', '--embed-metadata',
    ]
  } else {
    return false
  }

  const key = `${videoId}:${kind}:${payload.maxHeight ?? payload.audioFormat ?? ''}`
  if (activeDownloads.has(key)) {
    return false
  }

  const title = typeof payload.title === 'string' && payload.title.length > 0
    ? payload.title.slice(0, 120)
    : videoId

  activeDownloads.set(key, 0)
  updateProgressBar()

  emitStatus({ key, state: 'started', title })
  runDownload(key, videoId, title, formatArgs)
    .catch((error) => {
      console.error('[GreenTube] download failed', error)
      log(`FAILED ${videoId} ${key}\n${error instanceof Error ? error.message : String(error)}`)
      const raw = error instanceof Error ? error.message : String(error)
      // YouTube не отдаёт видео «анонимному» yt-dlp — нужен вход в аккаунт.
      const needsLogin = /confirm you.?re not a bot|LOGIN_REQUIRED|Sign in to confirm|cookies-from-browser/i.test(raw)
      const message = needsLogin
        ? tr('YouTube просит войти в аккаунт', 'YouTube asks you to sign in')
        : shortError(error)
      emitStatus({ key, state: 'error', title, message, needsLogin })
      notify(tr('Не удалось скачать', 'Download failed'), `${title}\n${message}`)
    })
    .finally(() => {
      activeDownloads.delete(key)
      updateProgressBar()
    })
  return true
}

/**
 * @param {string} key
 * @param {string} videoId
 * @param {string} title
 * @param {string[]} formatArgs
 */
async function runDownload(key, videoId, title, formatArgs) {
  const ytDlp = await ensureYtDlp()
  const outputDir = downloadsFolder()
  await mkdir(outputDir, { recursive: true })

  const args = [
    '--no-playlist',
    '--newline',
    '--no-mtime',
    '--progress',
    '--progress-template', `download:${PROGRESS_PREFIX}%(progress._percent_str)s`,
    '--print', 'after_move:filepath',
    '--js-runtimes', `node:${process.execPath}`,
    '-P', outputDir,
    '-o', '%(title).150B [%(id)s].%(ext)s',
    ...formatArgs,
  ]

  const ffmpeg = bundledBinary('ffmpeg')
  if (ffmpeg) {
    args.push('--ffmpeg-location', ffmpeg)
  }

  // Cookies — во временный файл, доступный только владельцу; удаляем после.
  let cookiesPath = null
  try {
    const cookies = await cookieProvider()
    if (cookies.length > 0) {
      const dir = join(app.getPath('userData'), 'tmp')
      await mkdir(dir, { recursive: true, mode: 0o700 })
      cookiesPath = join(dir, `cookies-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`)
      await writeFile(cookiesPath, netscapeCookies(cookies), { mode: 0o600 })
      args.push('--cookies', cookiesPath)
    }
  } catch (error) {
    console.warn('[GreenTube] cookies export failed', error)
    cookiesPath = null
  }
  args.push('--', `https://www.youtube.com/watch?v=${videoId}`)

  log(`START ${videoId} ${key} yt-dlp=${ytDlp} ffmpeg=${ffmpeg ?? '-'} cookies=${cookiesPath ? 'yes' : 'no'}`)
  notify(tr('Скачивание началось', 'Download started'), title)

  let lastReported = -10
  let filePath
  try {
    ({ filePath } = await runYtDlp(ytDlp, args, (percent) => {
      activeDownloads.set(key, percent)
      updateProgressBar()
      if (percent - lastReported >= 10 || percent >= 100) {
        lastReported = percent
        emitStatus({ key, state: 'progress', title, percent })
      }
    }))
  } finally {
    if (cookiesPath) await rm(cookiesPath, { force: true })
  }

  log(`DONE ${videoId} ${key} ${filePath ?? ''}`)
  emitStatus({ key, state: 'done', title, file: filePath ? basename(filePath) : null })

  notify(
    tr('Скачано', 'Downloaded'),
    filePath ? basename(filePath) : title,
    filePath ? () => shell.showItemInFolder(filePath) : () => shell.openPath(outputDir)
  )
}

/**
 * @param {string} ytDlp
 * @param {string[]} args
 * @param {(percent: number) => void} [onProgress]
 * @returns {Promise<{ filePath: string | null }>}
 */
function runYtDlp(ytDlp, args, onProgress) {
  return new Promise((resolve, reject) => {
    const child = spawn(ytDlp, args, {
      env: {
        ...process.env,
        // Даёт yt-dlp запускать Electron как Node.js для решения JS-задач YouTube.
        ELECTRON_RUN_AS_NODE: '1',
        PYTHONIOENCODING: 'utf-8',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let filePath = null
    let stdoutBuffer = ''
    const stderrTail = []

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk
      const lines = stdoutBuffer.split('\n')
      stdoutBuffer = lines.pop()
      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (line.startsWith(PROGRESS_PREFIX)) {
          const percent = Number.parseFloat(line.slice(PROGRESS_PREFIX.length))
          if (Number.isFinite(percent) && onProgress) {
            onProgress(percent)
          }
        } else if (line.length > 0 && existsSync(line)) {
          filePath = line
        }
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderrTail.push(chunk)
      if (stderrTail.length > 20) {
        stderrTail.shift()
      }
    })

    child.on('error', (error) => reject(new Error(`ERROR: ${tr('не удалось запустить yt-dlp', 'could not start yt-dlp')} (${error.code ?? error.message})`)))
    child.on('close', (code) => {
      const tail = stdoutBuffer.trim()
      if (tail.length > 0 && existsSync(tail)) {
        filePath = tail
      }
      if (code === 0) {
        resolve({ filePath })
      } else {
        reject(new Error(stderrTail.join('').trim() || `yt-dlp exited with code ${code}`))
      }
    })
  })
}

/**
 * Путь к бинарнику из Resources/bin или null (в режиме разработки).
 * @param {string} name
 */
function bundledBinary(name) {
  if (!app.isPackaged) {
    return null
  }
  const path = join(process.resourcesPath, 'bin', name)
  return existsSync(path) ? path : null
}

/**
 * Копирует встроенный yt-dlp в папку данных и раз в сутки обновляет его.
 * В режиме разработки используется yt-dlp из PATH.
 * @returns {Promise<string>}
 */
function ensureYtDlp() {
  if (ytDlpReady === null) {
    ytDlpReady = prepareYtDlp().catch((error) => {
      ytDlpReady = null
      throw error
    })
  }
  return ytDlpReady
}

async function prepareYtDlp() {
  if (process.env.GREENTUBE_YTDLP) {
    return process.env.GREENTUBE_YTDLP
  }
  const bundled = bundledBinary('yt-dlp')
  if (bundled === null) {
    return 'yt-dlp'
  }

  const binDir = join(app.getPath('userData'), 'bin')
  const local = join(binDir, 'yt-dlp')
  await mkdir(binDir, { recursive: true })

  if (!existsSync(local) || await isNewer(bundled, local)) {
    await copyFile(bundled, local)
    await chmod(local, 0o755)
    // Скопированный файл может унаследовать карантин macOS — снимаем его.
    await runQuiet('xattr', ['-d', 'com.apple.quarantine', local])
  }

  // yt-dlp часто обновляется под изменения YouTube. Обновляемся не чаще раза в сутки,
  // ошибки обновления не мешают скачиванию.
  try {
    const { mtimeMs } = await stat(local)
    if (Date.now() - mtimeMs > UPDATE_INTERVAL_MS) {
      await runQuiet(local, ['-U'])
      await runQuiet('touch', [local])
    }
  } catch (error) {
    console.warn('[GreenTube] yt-dlp update check failed', error)
  }

  return local
}

/**
 * @param {string} a
 * @param {string} b
 */
async function isNewer(a, b) {
  const [statA, statB] = await Promise.all([stat(a), stat(b)])
  return statA.mtimeMs > statB.mtimeMs
}

/**
 * @param {string} command
 * @param {string[]} args
 * @returns {Promise<void>}
 */
function runQuiet(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore' })
    child.on('error', () => resolve())
    child.on('close', () => resolve())
  })
}

function updateProgressBar() {
  let progress = -1
  if (activeDownloads.size > 0) {
    let sum = 0
    for (const value of activeDownloads.values()) {
      sum += value
    }
    progress = Math.max(0.01, Math.min(1, sum / activeDownloads.size / 100))
  }
  for (const window of BaseWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.setProgressBar(progress)
    }
  }
}

/**
 * @param {string} title
 * @param {string} body
 * @param {() => void} [onClick]
 */
function notify(title, body, onClick) {
  if (!Notification.isSupported()) {
    return
  }
  const notification = new Notification({ title, body, silent: onClick === undefined })
  if (onClick) {
    notification.on('click', onClick)
  }
  notification.show()
}

/**
 * @param {unknown} error
 */
function shortError(error) {
  const message = error instanceof Error ? error.message : String(error)
  const errorLine = message.split('\n').reverse().find(line => line.includes('ERROR')) ?? message
  return errorLine.replace(/^ERROR:\s*/, '').slice(0, 200)
}

/** Принудительно обновить встроенный yt-dlp (пункт меню). */
async function updateYtDlp() {
  const ytDlp = await ensureYtDlp()
  const ok = await new Promise((resolve) => {
    const child = spawn(ytDlp, ['-U'], { stdio: 'ignore' })
    child.on('error', () => resolve(false))
    child.on('close', code => resolve(code === 0))
  })
  notify('GreenTube', ok
    ? tr('yt-dlp обновлён', 'yt-dlp is up to date')
    : tr('Не удалось обновить yt-dlp', 'Could not update yt-dlp'))
}

function downloadsFolder() {
  return join(app.getPath('downloads'), 'GreenTube')
}

module.exports = { startDownload, updateYtDlp, downloadsFolder, setStatusListener, setCookieProvider, logFile }
