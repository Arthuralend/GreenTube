package app.greentube.core

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import kotlin.math.roundToInt
import android.os.Process
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/**
 * Общая часть приложений для ТВ и телефона: настоящий YouTube в WebView с «патчами»
 * GreenTube (assets/patches.js и site.js приложения), панель, скачивание, таймер сна.
 */
abstract class YouTubeActivity : Activity() {
    /** Адрес сайта без пути; в отладочной сборке — адрес тестового сервера. */
    protected abstract var site: String
    protected abstract val homePath: String
    protected abstract val userAgent: String

    /** Выше какого качества видео не просить; 0 — не ограничивать. */
    protected open val maxVideoHeight get() = 0

    /** То же для видео 50–60 кадров/с, оно вдвое тяжелее. */
    protected open val maxSmoothHeight get() = maxVideoHeight
    /** Просить H.264 вместо VP9, если он у видео есть. */
    protected open val preferH264 get() = false

    /** Где ещё, кроме [site], нужны патчи. */
    protected open val otherSites: Set<String> = emptySet()

    protected abstract fun createPanel(): Panel
    protected abstract fun openPanel(focus: Int = 0)

    /** Куда можно сохранять загрузки. */
    protected abstract fun storages(context: Context): List<Volume>

    /** Адрес страницы с видео. */
    protected abstract fun videoUrl(id: String): String

    protected open fun createWebView() = WebView(this)
    protected open fun createChromeClient(): WebChromeClient = ChromeClient()
    protected open fun onPageLoaded(uri: Uri) = Unit
    protected open fun onStateChanged(message: JSONObject) = Unit
    protected open fun onSiteMessage(message: JSONObject) = Unit
    protected open fun openExternal(uri: Uri) = Unit

    protected val main = Handler(Looper.getMainLooper())
    protected lateinit var settings: Settings
    protected lateinit var root: FrameLayout
    protected lateinit var web: WebView
    protected lateinit var panel: Panel
    private lateinit var cover: LinearLayout
    private lateinit var coverText: TextView
    private lateinit var toast: TextView
    private var script: ScriptHandler? = null

    /** false, если WebView слишком старый или отладочной сборке не дали тестовый сервер. */
    protected var started = false
        private set

    // Что сейчас на экране (сообщает patches.js).
    protected var videoId: String? = null
    protected var videoTitle = ""
    protected var playing = false
    protected var pageReady = false
        private set

    private var speed = 1.0
    private var retries = 0
    private var sleepAt = 0L
    private var testMode = false

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        settings = Settings(this)
        Volume.all = ::storages
        buildViews()
        if (BuildConfig.DEBUG && !useTestServer(intent)) {
            showCover("Отладочная сборка работает только с тестовой страницей (testServer).")
            return
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        ) {
            showCover(tr(
                "Обновите «Android System WebView» в Google Play и откройте GreenTube снова.",
                "Update Android System WebView from Google Play and open GreenTube again.",
            ))
            return
        }
        started = true
        setUpWeb()
        web.loadUrl(linkedVideo(intent)?.let(::videoUrl) ?: state?.getString("url") ?: (site + homePath))
        Downloads.listeners += onDownload
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        if (started) state.putString("url", web.url)
    }

    /**
     * Отладочная сборка открывает только страницу теста и никогда — настоящий YouTube.
     * Адрес запоминаем: систему могут попросить открыть приложение заново по ссылке.
     */
    private fun useTestServer(intent: Intent): Boolean {
        val prefs = getSharedPreferences("test", MODE_PRIVATE)
        intent.getStringExtra("testServer")?.let { prefs.edit().putString("server", it).commit() }
        val server = prefs.getString("server", null) ?: return false
        testMode = true
        site = server
        Api.sponsorBlock = server
        Api.dislikes = server
        Api.thumbnails = "$server/thumb"
        Downloads.watchUrl = "$server/clip?v="
        return true
    }

    // --- Экран --------------------------------------------------------------------

    private fun buildViews() {
        root = FrameLayout(this)
        web = createWebView().apply { setBackgroundColor(Color.BLACK) }
        root.addView(web)

        val side = if (isTv) 80 else 32
        coverText = TextView(this).apply {
            textSize = 18f; setTextColor(Color.WHITE); gravity = Gravity.CENTER; setPadding(dp(side), dp(20), dp(side), 0)
        }
        cover = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(0xFF0F0F0F.toInt())
            isClickable = true
            addView(ImageView(context).apply { setImageResource(applicationInfo.icon) }, LinearLayout.LayoutParams(dp(110), dp(110)))
            addView(coverText)
        }
        root.addView(cover)

        toast = TextView(this).apply {
            textSize = 16f; setTextColor(Color.WHITE); maxWidth = dp(if (isTv) 520 else 340); alpha = 0f
            setPadding(dp(18), dp(12), dp(18), dp(12))
            background = GradientDrawable().apply { setColor(0xF0202020.toInt()); cornerRadius = dp(8).toFloat(); setStroke(dp(2), GREEN) }
        }
        root.addView(toast, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or if (isTv) Gravity.START else Gravity.CENTER_HORIZONTAL).apply {
            if (isTv) setMargins(dp(32), dp(28), 0, 0) else setMargins(dp(12), dp(64), dp(12), 0)
        })

        panel = createPanel()
        root.addView(panel)
        setContentView(root)
        web.requestFocus()
    }

    private fun showCover(text: String) {
        coverText.text = text
        cover.visibility = View.VISIBLE
    }

    private val hideToast = Runnable { toast.animate().alpha(0f).setDuration(200).start() }
    /** В маленьком окне подсказка закрыла бы всё видео. */
    protected var hideToasts = false
        set(value) { field = value; if (value) toast.visibility = View.GONE }

    protected fun showToast(text: String, ms: Long = 3000) {
        toast.text = text
        toast.animate().cancel()
        toast.alpha = 1f
        main.removeCallbacks(hideToast)
        main.postDelayed(hideToast, ms)
        toast.visibility = if (hideToasts) View.GONE else View.VISIBLE
        testLog("toast: $text")
    }

    protected fun testLog(text: String) {
        if (BuildConfig.DEBUG) Log.i("GreenTubeTest", text)
    }

    // --- Страница YouTube --------------------------------------------------------------

    protected open inner class ChromeClient : WebChromeClient() {
        override fun onCloseWindow(window: WebView) = finish()
        // Без постера: иначе перед видео мелькает серый значок «Play».
        override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    }

    private fun isOurs(uri: Uri): Boolean {
        val host = uri.host.orEmpty()
        if (testMode) return host == Uri.parse(site).host
        // Вход в аккаунт ставит cookies и на национальных доменах Google.
        return uri.scheme == "https" && (host == "youtube.com" || host.endsWith(".youtube.com") || Regex("(.+\\.)?google\\.[a-z]{2,3}(\\.[a-z]{2})?").matches(host))
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setUpWeb() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        CookieManager.getInstance().setAcceptCookie(true)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            allowFileAccess = false
            allowContentAccess = false
            userAgentString = userAgent
        }
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        WebViewCompat.addWebMessageListener(web, "greentubeBridge", origins()) { _, message, _, isMainFrame, reply ->
            if (isMainFrame) message.data?.let { onPageMessage(JSONObject(it), reply) }
        }
        installScript()

        web.webChromeClient = createChromeClient()
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                // Ссылки из описаний идут через youtube.com/redirect?q=…
                val target = request.url.takeIf { it.path == "/redirect" }?.getQueryParameter("q")?.let(Uri::parse) ?: request.url
                if (isOurs(target)) return false
                openExternal(target)
                return true
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                pageReady = false
                main.removeCallbacks(watchdog)
                main.postDelayed(watchdog, 25_000)
            }

            override fun onPageFinished(view: WebView, url: String) {
                val uri = Uri.parse(url)
                // Страницы входа Google наших сообщений не присылают.
                if (uri.host != Uri.parse(site).host) pageShown()
                onPageLoaded(uri)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) onOffline()
            }

            // По умолчанию необработанный Escape превращается в «Назад» и закрывает приложение.
            override fun onUnhandledKeyEvent(view: WebView, event: KeyEvent) = Unit

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // Странице не хватило памяти: открываем заново, а не падаем.
                recreate()
                return true
            }
        }
    }

    private fun origins() = (if (testMode) emptySet() else otherSites) + site

    private fun pageConfig() = JSONObject()
        .put("adblock", settings.isOn(Settings.ADBLOCK))
        .put("sponsorBlock", settings.isOn(Settings.SPONSORBLOCK))
        .put("av1", Hardware.av1).put("vp9", Hardware.vp9).put("h264", preferH264).put("maxHeight", maxVideoHeight).put("smoothHeight", maxSmoothHeight)

    private fun installScript() {
        val source = listOf("patches.js", "site.js").joinToString("\n") { file -> assets.open(file).bufferedReader().use { it.readText() } }
        script?.remove()
        script = WebViewCompat.addDocumentStartJavaScript(web, "(function (config) {$source\n})(${pageConfig()})", origins())
    }

    /** Полная загрузка главной. Метка времени нужна, чтобы WebView не ограничился сменой #адреса. */
    protected fun loadHome() = web.loadUrl("$site$homePath?t=${System.currentTimeMillis()}")

    private fun onOffline() {
        main.removeCallbacks(watchdog)
        showCover(tr("Нет связи с YouTube. Проверьте интернет — попробую снова через несколько секунд.", "Can't reach YouTube. Check the internet — retrying in a few seconds."))
        main.removeCallbacks(retry)
        main.postDelayed(retry, 5000)
    }

    private fun pageShown() {
        pageReady = true
        retries = 0
        main.removeCallbacks(watchdog)
        cover.visibility = View.GONE
    }

    private val retry = Runnable { web.reload() }
    private val watchdog = Runnable {
        if (!pageReady && retries < 2) {
            retries++
            web.reload()
        } else {
            cover.visibility = View.GONE
        }
    }

    /** Команда странице, см. commands в patches.js и site.js. */
    protected fun page(command: String, value: Any? = null) {
        val argument = if (value is String) JSONObject.quote(value) else value.toString()
        web.evaluateJavascript("window.__greentube && window.__greentube.command('$command', $argument)", null)
    }

    private fun onPageMessage(message: JSONObject, reply: JavaScriptReplyProxy) {
        testLog("page: $message")
        when (message.getString("type")) {
            "ready" -> pageShown()
            "state" -> {
                videoId = message.optString("videoId").takeIf { VIDEO_ID.matches(it) }
                videoTitle = message.optString("title")
                playing = message.optBoolean("playing")
                if (playing) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                onStateChanged(message)
            }
            "segments" -> {
                val id = message.optString("videoId")
                if (!settings.isOn(Settings.SPONSORBLOCK) || !VIDEO_ID.matches(id)) return
                Api.io.execute {
                    val list = runCatching { Api.segments(id) }.getOrNull() ?: return@execute
                    main.post { reply.postMessage(JSONObject().put("type", "segments").put("videoId", id).put("segments", list).toString()) }
                }
            }
            "segmentSkipped" -> showToast(tr("Пропущено: ", "Skipped: ") + when (message.optString("category")) {
                "sponsor" -> tr("спонсорская вставка", "sponsor")
                "selfpromo" -> tr("самореклама", "self-promotion")
                else -> tr("просьба подписаться", "interaction reminder")
            })
            "adSkipped" -> showToast(tr("Реклама пропущена", "Ad skipped"))
            "position" -> showToast(formatTime(message.getDouble("time")) + " / " + formatTime(message.getDouble("duration")), 1500)
            "exit" -> finish()
            "stats" -> showDiagnostics(message)
            else -> onSiteMessage(message)
        }
    }

    // --- Страницы панели ---------------------------------------------------------------------

    protected fun showMenu(items: List<Panel.Item>, focus: Int) {
        val id = videoId
        panel.show(if (id != null && videoTitle.isNotEmpty()) videoTitle else "GreenTube", "", items, focus)
        if (id != null && settings.isOn(Settings.DISLIKES)) Api.io.execute {
            val votes = runCatching { Api.votes(id) }.getOrNull() ?: return@execute
            main.post { if (panel.isOpen && videoId == id) panel.setNote("👍 ${formatCount(votes.first)}   👎 ${formatCount(votes.second)}") }
        }
        testLog("panel open: $videoTitle")
    }

    protected fun downloadItem(id: String) = Panel.Item(tr("⬇  Скачать…", "⬇  Download…"), keepOpen = true) { downloadPage(id, videoTitle) { openPanel() } }
    protected fun speedItem(index: Int) = Panel.Item(tr("⏩  Скорость: ", "⏩  Speed: ") + speedLabel(speed), keepOpen = true) { speedPage(index) }
    protected fun downloadsItem() = Panel.Item(tr("📁  Мои загрузки", "📁  My downloads")) { startActivity(Intent(this, DownloadsActivity::class.java)) }
    protected fun sleepItem() = Panel.Item(sleepLabel(), keepOpen = true) { sleepPage() }

    protected fun downloadPage(id: String, title: String, back: (() -> Unit)?) {
        val free = Volume.current(this)?.let { tr("Свободно ", "Free ") + formatSize(it.free) + " · " + it.label }.orEmpty()
        val options = listOf(
            1080 to "1080p", 720 to "720p", 480 to "480p", 2160 to "2160p (4K)",
            DownloadTask.M4A to tr("Только звук (M4A)", "Audio only (M4A)"), DownloadTask.MP3 to tr("Только звук (MP3)", "Audio only (MP3)"),
        )
        panel.show(tr("Скачать", "Download"), free, options.map { (height, label) ->
            Panel.Item(label) { startDownload(DownloadTask(id, title.ifEmpty { id }, height)) }
        }, back = back)
    }

    protected open fun startDownload(task: DownloadTask) {
        showToast(if (Downloads.start(this, task)) tr("Скачиваю: ", "Downloading: ") + task.title else tr("Это видео уже скачивается", "Already downloading"))
    }

    private fun speedLabel(value: Double) = if (value == 1.0) tr("обычная", "normal") else "${value.toString().removeSuffix(".0")}×"

    private fun speedPage(index: Int) {
        val speeds = listOf(0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0)
        panel.show(tr("Скорость", "Speed"), "", speeds.map { value ->
            Panel.Item(speedLabel(value) + if (value == speed) "  ✓" else "") {
                speed = value
                page("speed", value)
                showToast(tr("Скорость: ", "Speed: ") + speedLabel(value))
            }
        }, focus = speeds.indexOf(speed), back = { openPanel(index) })
    }

    /** @param toggles ключ настройки и подпись. */
    protected fun settingsPage(toggles: List<Pair<String, String>>, extra: List<Panel.Item> = emptyList(), focus: Int = 0) {
        val version = packageManager.getPackageInfo(packageName, 0).versionName
        panel.show(tr("Настройки", "Settings"), "GreenTube $version", toggles.mapIndexed { i, (key, label) ->
            Panel.Item((if (settings.isOn(key)) "☑  " else "☐  ") + label, keepOpen = true) {
                settings.set(key, !settings.isOn(key))
                applyConfig()
                onSettingsChanged()
                settingsPage(toggles, extra, i)
            }
        } + extra, focus, back = { openPanel() })
    }

    /** Новые ограничения качества: для открытой страницы и для следующих. */
    protected fun applyConfig() {
        installScript()
        page("config", pageConfig())
    }

    protected open fun onSettingsChanged() = Unit

    protected fun commonToggles() = listOf(
        Settings.ADBLOCK to tr("Блокировать рекламу", "Block ads"),
        Settings.SPONSORBLOCK to tr("Пропускать спонсорские вставки", "Skip sponsored segments"),
        Settings.DISLIKES to tr("Показывать дизлайки в панели", "Show dislikes in the panel"),
    )

    protected fun diagnosticsItem() = Panel.Item(tr("ℹ  Диагностика", "ℹ  Diagnostics"), keepOpen = true) { page("stats") }

    /** Сведения, по которым видно, почему видео тормозит. */
    @Suppress("DEPRECATION")
    private fun showDiagnostics(stats: JSONObject) {
        val yes = { ok: Boolean -> if (ok) tr("да", "yes") else tr("нет", "no") }
        val frames = stats.optInt("frames")
        val dropped = stats.optInt("dropped")
        val lines = listOf(
            "${Build.MANUFACTURER} ${Build.MODEL} · Android ${Build.VERSION.RELEASE}",
            "WebView " + WebViewCompat.getCurrentWebViewPackage(this)?.versionName,
            tr("Система: ", "System: ") + (if (Build.SUPPORTED_64_BIT_ABIS.isNotEmpty()) "64" else "32") + tr("-бит, приложение: ", "-bit, app: ") +
                (if (Process.is64Bit()) "64" else "32") + tr("-бит", "-bit"),
            "OpenGL ES ${Hardware.glVersion(this)} · ${Hardware.memoryMb(this)} " + tr("МБ", "MB"),
            tr("Аппаратно: VP9 — ", "Hardware: VP9 — ") + yes(Hardware.vp9) + ", AV1 — " + yes(Hardware.av1),
            tr("Экран: ", "Screen: ") + "${root.width}×${root.height} ${windowManager.defaultDisplay.refreshRate.roundToInt()} " + tr("Гц, ", "Hz, ") + tr("страница: ", "page: ") + "${web.width}×${web.height} / ${stats.optString("page")}",
            if (frames == 0) tr("Видео: не играет", "Video: not playing")
            else tr("Видео: ", "Video: ") + "${stats.optInt("width")}×${stats.optInt("height")} ${stats.optString("codec")}" +
                if (stats.optInt("fps") > 0) ", ${stats.optInt("fps")} " + tr("кадров/с, за 10 с потеряно ", "fps, lost in 10 s: ") + "${stats.optInt("lost")}%" else "",
            tr("Пропущено кадров: ", "Dropped frames: ") + "$dropped / $frames" + if (frames > 0) " (${dropped * 100 / frames}%)" else "",
        )
        panel.show(tr("Диагностика", "Diagnostics"), lines.joinToString("\n"), listOf(
            Panel.Item(tr("Обновить", "Refresh"), keepOpen = true) { page("stats") },
        ), back = { openPanel() })
        testLog("diagnostics: ${lines.joinToString(" | ")}")
    }

    private val sleep = Runnable {
        sleepAt = 0
        page("pause")
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        main.postDelayed({ finish() }, 500)
    }

    private fun sleepLabel(): String {
        val left = (sleepAt - SystemClock.elapsedRealtime() + 59_999) / 60_000
        return tr("🌙  Таймер сна: ", "🌙  Sleep timer: ") + if (sleepAt == 0L) tr("выкл.", "off") else "$left " + tr("мин", "min")
    }

    private fun sleepPage() {
        panel.show(tr("Таймер сна", "Sleep timer"), "", listOf(0, 15, 30, 60, 90, 120).map { minutes ->
            Panel.Item(if (minutes == 0) tr("Выключить", "Off") else "$minutes " + tr("мин", "min")) {
                main.removeCallbacks(sleep)
                sleepAt = if (minutes == 0) 0 else SystemClock.elapsedRealtime() + minutes * 60_000L
                if (minutes > 0) main.postDelayed(sleep, minutes * 60_000L)
                showToast(sleepLabel())
            }
        }, back = { openPanel() })
    }

    // --- Ссылки и жизненный цикл ----------------------------------------------------------------------

    protected fun linkedVideo(intent: Intent?) = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data?.let(::videoIdOf)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val id = linkedVideo(intent) ?: return
        if (started) openVideo(id)
    }

    protected open fun openVideo(id: String) = web.loadUrl(videoUrl(id))

    protected fun launch(intent: Intent) = try {
        startActivity(intent); true
    } catch (_: ActivityNotFoundException) {
        false
    }

    private val onDownload: (Downloads.Event) -> Unit = { event ->
        when (event) {
            is Downloads.Event.Progress -> if (event.task.percent % 25 == 0 && event.task.percent in 25..75) showToast("⬇ ${event.task.percent}% · ${event.task.title}")
            is Downloads.Event.Done -> showToast(tr("Скачано: ", "Downloaded: ") + event.task.title + tr(" (панель → Мои загрузки)", " (panel → My downloads)"), 6000)
            is Downloads.Event.Failed -> showToast(tr("Не удалось скачать: ", "Download failed: ") + event.message, 9000)
        }
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        Downloads.listeners -= onDownload
        main.removeCallbacksAndMessages(null)
        web.destroy()
        super.onDestroy()
    }
}

/** ID видео из ссылки watch?v=, youtu.be/, /shorts/, /live/ или /embed/. */
fun videoIdOf(uri: Uri): String? {
    if (!uri.isHierarchical) return null
    val host = uri.host.orEmpty()
    val path = uri.pathSegments
    val id = when {
        host == "youtu.be" -> path.firstOrNull()
        path.firstOrNull() in listOf("shorts", "live", "embed") -> path.getOrNull(1)
        else -> uri.getQueryParameter("v")
    }
    return id?.takeIf { VIDEO_ID.matches(it) }
}
