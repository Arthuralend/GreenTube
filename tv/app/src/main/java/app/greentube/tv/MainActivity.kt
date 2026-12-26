package app.greentube.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognizerIntent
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
 * Настоящая ТВ-версия YouTube (youtube.com/tv) с «патчами» GreenTube.
 * Страница отвечает за видео и ленты, приложение — за пульт, панель и скачивание.
 */
class MainActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var settings: Settings
    private lateinit var web: WebView
    private lateinit var panel: Panel
    private lateinit var cover: LinearLayout
    private lateinit var coverText: TextView
    private lateinit var toast: TextView
    private var script: ScriptHandler? = null

    // Что сейчас на экране (сообщает page.js).
    private var videoId: String? = null
    private var videoTitle = ""
    private var playing = false
    private var pageReady = false

    private var speed = 1.0
    private var retries = 0
    private var triedAgents = 0
    private var homeUrl = "https://www.youtube.com/tv"
    private var sleepAt = 0L

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        settings = Settings(this)
        buildViews()
        if (BuildConfig.DEBUG && !useTestServer(intent)) {
            showCover("Отладочная сборка работает только с тестовой страницей (testServer).")
            return
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        ) {
            showCover(tr(
                "Обновите «Android System WebView» в Google Play на телевизоре и откройте GreenTube снова.",
                "Update Android System WebView from Google Play on this TV and open GreenTube again.",
            ))
            return
        }
        setUpWeb()
        web.loadUrl(startUrl(intent))
        Downloads.listeners += onDownload
    }

    /**
     * Отладочная сборка открывает только страницу теста и никогда — настоящий YouTube.
     * Адрес запоминаем: систему могут попросить открыть приложение заново по ссылке.
     */
    private fun useTestServer(intent: Intent): Boolean {
        val prefs = getSharedPreferences("test", MODE_PRIVATE)
        intent.getStringExtra("testServer")?.let { prefs.edit().putString("server", it).commit() }
        val server = prefs.getString("server", null) ?: return false
        homeUrl = "$server/tv"
        Api.sponsorBlock = server
        Api.dislikes = server
        Downloads.watchUrl = "$server/watch?v="
        return true
    }

    // --- Экран --------------------------------------------------------------------

    private fun buildViews() {
        val root = FrameLayout(this)
        web = WebView(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(web)

        coverText = TextView(this).apply {
            textSize = 18f; setTextColor(Color.WHITE); gravity = Gravity.CENTER; setPadding(dp(80), dp(20), dp(80), 0)
        }
        cover = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(getColor(R.color.background))
            addView(ImageView(context).apply { setImageResource(R.mipmap.icon) }, LinearLayout.LayoutParams(dp(110), dp(110)))
            addView(coverText)
        }
        root.addView(cover)

        toast = TextView(this).apply {
            textSize = 16f; setTextColor(Color.WHITE); maxWidth = dp(520); alpha = 0f
            setPadding(dp(18), dp(12), dp(18), dp(12))
            background = GradientDrawable().apply { setColor(0xF0202020.toInt()); cornerRadius = dp(8).toFloat(); setStroke(dp(2), GREEN) }
        }
        root.addView(toast, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.START).apply { setMargins(dp(32), dp(28), 0, 0) })

        panel = Panel(this) { web.requestFocus() }
        root.addView(panel)
        setContentView(root)
        web.requestFocus()
    }

    private fun showCover(text: String) {
        coverText.text = text
        cover.visibility = View.VISIBLE
    }

    private val hideToast = Runnable { toast.animate().alpha(0f).setDuration(200).start() }
    private fun showToast(text: String, ms: Long = 3000) {
        toast.text = text
        toast.animate().cancel()
        toast.alpha = 1f
        main.removeCallbacks(hideToast)
        main.postDelayed(hideToast, ms)
        if (BuildConfig.DEBUG) Log.i("GreenTubeTest", "toast: $text")
    }

    // --- Страница YouTube --------------------------------------------------------------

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
            userAgentString = Settings.USER_AGENTS[settings.agent]
        }
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        val origin = Uri.parse(homeUrl).let { "${it.scheme}://${it.authority}" }
        WebViewCompat.addWebMessageListener(web, "greentubeBridge", setOf(origin)) { _, message, _, isMainFrame, reply ->
            if (isMainFrame) message.data?.let { onPageMessage(JSONObject(it), reply) }
        }
        installScript()

        web.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView) = finish()
            // Без постера: иначе перед видео мелькает серый значок «Play».
            override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val host = request.url.host.orEmpty()
                val ours = host == Uri.parse(homeUrl).host || listOf("youtube.com", "google.com").any { host == it || host.endsWith(".$it") }
                return !ours
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                pageReady = false
                main.removeCallbacks(watchdog)
                main.postDelayed(watchdog, 25_000)
            }

            override fun onPageFinished(view: WebView, url: String) {
                // Вместо ТВ-интерфейса пришёл обычный сайт — представляемся другим телевизором.
                val uri = Uri.parse(url)
                if (uri.host?.endsWith("youtube.com") == true && uri.path?.startsWith("/tv") != true && triedAgents < Settings.USER_AGENTS.size - 1) {
                    triedAgents++
                    switchAgent()
                }
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) onOffline()
            }

            // По умолчанию необработанный Escape превращается в «Назад» и закрывает приложение.
            // Выходом управляет сам YouTube (или пункт «Выйти» в панели).
            override fun onUnhandledKeyEvent(view: WebView, event: KeyEvent) = Unit

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // Странице не хватило памяти: открываем заново, а не падаем.
                recreate()
                return true
            }
        }
    }

    private fun pageConfig() = JSONObject()
        .put("adblock", settings.isOn(Settings.ADBLOCK))
        .put("sponsorBlock", settings.isOn(Settings.SPONSORBLOCK))

    private fun installScript() {
        val source = assets.open("page.js").bufferedReader().use { it.readText() }
        val origin = Uri.parse(homeUrl).let { "${it.scheme}://${it.authority}" }
        script?.remove()
        script = WebViewCompat.addDocumentStartJavaScript(web, "(function (config) {$source\n})(${pageConfig()})", setOf(origin))
    }

    private fun switchAgent() {
        settings.agent = (settings.agent + 1) % Settings.USER_AGENTS.size
        web.settings.userAgentString = Settings.USER_AGENTS[settings.agent]
        loadHome()
    }

    /** Полная загрузка главной. Метка времени нужна, чтобы WebView не ограничился сменой #адреса. */
    private fun loadHome() = web.loadUrl("$homeUrl?t=${System.currentTimeMillis()}")

    private fun onOffline() {
        main.removeCallbacks(watchdog)
        showCover(tr("Нет связи с YouTube. Проверьте интернет — попробую снова через несколько секунд.", "Can't reach YouTube. Check the internet — retrying in a few seconds."))
        main.removeCallbacks(reload)
        main.postDelayed(reload, 5000)
    }

    private val reload = Runnable { loadHome() }
    private val watchdog = Runnable {
        if (!pageReady && retries < 2) {
            retries++
            loadHome()
        } else {
            cover.visibility = View.GONE
        }
    }

    private fun page(command: String, value: Any? = null) {
        val argument = if (value is String) JSONObject.quote(value) else value.toString()
        web.evaluateJavascript("window.__greentube && window.__greentube.command('$command', $argument)", null)
    }

    private fun onPageMessage(message: JSONObject, reply: JavaScriptReplyProxy) {
        if (BuildConfig.DEBUG) Log.i("GreenTubeTest", "page: $message")
        when (message.getString("type")) {
            "ready" -> {
                pageReady = true
                retries = 0
                main.removeCallbacks(watchdog)
                cover.visibility = View.GONE
            }
            "state" -> {
                videoId = message.optString("videoId").takeIf { VIDEO_ID.matches(it) }
                videoTitle = message.optString("title")
                playing = message.optBoolean("playing")
                if (playing) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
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
        }
    }

    // --- Пульт ----------------------------------------------------------------------------

    /** Удержание кнопки (OK или «Назад») открывает панель. */
    private var heldKey = 0
    private var holdFired = false
    private val hold = Runnable { holdFired = true; openPanel() }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        val down = event.action == KeyEvent.ACTION_DOWN
        // Отпускание кнопки, удержанием которой открыли панель, никуда не передаём.
        if (holdFired && code == heldKey) {
            if (!down) { holdFired = false; heldKey = 0 }
            return true
        }
        if (panel.isOpen) return panel.handleKey(event) { super.dispatchKeyEvent(it) }

        when (code) {
            KeyEvent.KEYCODE_BACK -> { tapOrHold(event, KeyEvent.KEYCODE_ESCAPE); return true }
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_BUTTON_A -> {
                // В лентах удержание OK — меню самого YouTube, поэтому наша панель — только на видео.
                if (videoId != null) tapOrHold(event, KeyEvent.KEYCODE_ENTER) else send(event, KeyEvent.KEYCODE_ENTER)
                return true
            }
            KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_PROG_GREEN, KeyEvent.KEYCODE_BUTTON_Y -> { if (down && event.repeatCount == 0) openPanel(); return true }
            KeyEvent.KEYCODE_SEARCH -> { if (down && event.repeatCount == 0) voiceSearch(); return true }
        }
        if (videoId != null) {
            val action: (() -> Unit)? = when (code) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_SPACE -> ({ if (event.repeatCount == 0) page("toggle") })
                KeyEvent.KEYCODE_MEDIA_PLAY -> ({ page("play") })
                KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> ({ page("pause") })
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_BUTTON_R1 -> ({ page("seek", seekStep(event)) })
                KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_BUTTON_L1 -> ({ page("seek", -seekStep(event)) })
                in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> ({ page("seekPercent", (code - KeyEvent.KEYCODE_0) * 10) })
                else -> null
            }
            if (action != null) { if (down) action(); return true }
            if (code == KeyEvent.KEYCODE_CHANNEL_UP) { send(event, KeyEvent.KEYCODE_MEDIA_NEXT); return true }
            if (code == KeyEvent.KEYCODE_CHANNEL_DOWN) { send(event, KeyEvent.KEYCODE_MEDIA_PREVIOUS); return true }
        }
        return super.dispatchKeyEvent(event)
    }

    /** Чем дольше держим перемотку, тем крупнее шаг. */
    private fun seekStep(event: KeyEvent) = when { event.repeatCount < 5 -> 10; event.repeatCount < 20 -> 30; else -> 60 }

    /** Короткое нажатие отдаём странице как [webKey], удержание открывает панель. */
    private fun tapOrHold(event: KeyEvent, webKey: Int) {
        if (event.action == KeyEvent.ACTION_DOWN) {
            if (event.repeatCount == 0) {
                heldKey = event.keyCode
                main.postDelayed(hold, 550)
            } else if (event.isLongPress) {
                main.removeCallbacks(hold)
                hold.run()
            }
        } else if (heldKey == event.keyCode) {
            main.removeCallbacks(hold)
            heldKey = 0
            val now = SystemClock.uptimeMillis()
            web.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, webKey, 0))
            web.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, webKey, 0))
        }
    }

    private fun send(event: KeyEvent, webKey: Int) {
        web.dispatchKeyEvent(KeyEvent(event.downTime, event.eventTime, event.action, webKey, event.repeatCount))
    }

    // --- Панель GreenTube --------------------------------------------------------------------

    private fun openPanel(focus: Int = 0) {
        val id = videoId
        val items = buildList {
            if (id != null) {
                add(Panel.Item(tr("⬇  Скачать…", "⬇  Download…"), keepOpen = true) { downloadPage(id) })
                add(Panel.Item(tr("⏩  Скорость: ", "⏩  Speed: ") + speedLabel(speed), keepOpen = true) { speedPage() })
            }
            add(Panel.Item(tr("📁  Мои загрузки", "📁  My downloads")) { startActivity(Intent(this@MainActivity, DownloadsActivity::class.java)) })
            if (voiceIntent().resolveActivity(packageManager) != null) add(Panel.Item(tr("🎤  Голосовой поиск", "🎤  Voice search")) { voiceSearch() })
            add(Panel.Item(sleepLabel(), keepOpen = true) { sleepPage() })
            add(Panel.Item(tr("⚙  Настройки", "⚙  Settings"), keepOpen = true) { settingsPage() })
            add(Panel.Item(tr("🏠  Главная YouTube", "🏠  YouTube home")) { loadHome() })
            add(Panel.Item(tr("✕  Выйти", "✕  Exit")) { finish() })
        }
        panel.show(if (id != null && videoTitle.isNotEmpty()) videoTitle else "GreenTube", "", items, focus)
        if (id != null && settings.isOn(Settings.DISLIKES)) Api.io.execute {
            val votes = runCatching { Api.votes(id) }.getOrNull() ?: return@execute
            main.post { if (panel.isOpen && videoId == id) panel.setNote("👍 ${formatCount(votes.first)}   👎 ${formatCount(votes.second)}") }
        }
        if (BuildConfig.DEBUG) Log.i("GreenTubeTest", "panel open: $videoTitle")
    }

    private fun downloadPage(id: String) {
        val free = Volume.current(this)?.let { tr("Свободно ", "Free ") + formatSize(it.free) + " · " + it.label }.orEmpty()
        val options = listOf(1080 to "1080p", 720 to "720p", 480 to "480p", 2160 to "2160p (4K)", 0 to tr("Только звук (M4A)", "Audio only (M4A)"))
        panel.show(tr("Скачать", "Download"), free, options.map { (height, label) ->
            Panel.Item(label) {
                val task = DownloadTask(id, videoTitle.ifEmpty { id }, height)
                showToast(if (Downloads.start(this, task)) tr("Скачиваю: ", "Downloading: ") + task.title else tr("Это видео уже скачивается", "Already downloading"))
            }
        }, back = { openPanel() })
    }

    private fun speedLabel(value: Double) = if (value == 1.0) tr("обычная", "normal") else "${value.toString().removeSuffix(".0")}×"

    private fun speedPage() {
        val speeds = listOf(0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0)
        panel.show(tr("Скорость", "Speed"), "", speeds.map { value ->
            Panel.Item(speedLabel(value) + if (value == speed) "  ✓" else "") {
                speed = value
                page("speed", value)
                showToast(tr("Скорость: ", "Speed: ") + speedLabel(value))
            }
        }, focus = speeds.indexOf(speed), back = { openPanel(1) })
    }

    private fun settingsPage(focus: Int = 0) {
        fun toggle(index: Int, key: String, label: String) = Panel.Item((if (settings.isOn(key)) "☑  " else "☐  ") + label, keepOpen = true) {
            settings.set(key, !settings.isOn(key))
            installScript()
            page("config", pageConfig())
            settingsPage(index)
        }
        panel.show(tr("Настройки", "Settings"), "GreenTube TV ${BuildConfig.VERSION_NAME}", listOf(
            toggle(0, Settings.ADBLOCK, tr("Блокировать рекламу", "Block ads")),
            toggle(1, Settings.SPONSORBLOCK, tr("Пропускать спонсорские вставки", "Skip sponsored segments")),
            toggle(2, Settings.DISLIKES, tr("Показывать дизлайки в панели", "Show dislikes in the panel")),
            Panel.Item(tr("Режим интерфейса: ", "Interface mode: ") + "${settings.agent + 1} / ${Settings.USER_AGENTS.size}") { switchAgent() },
        ), focus, back = { openPanel() })
    }

    // --- Таймер сна ------------------------------------------------------------------------------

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

    // --- Голос -------------------------------------------------------------------------------------

    private fun voiceIntent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH)

    private fun voiceSearch() {
        try {
            @Suppress("DEPRECATION") startActivityForResult(voiceIntent(), 1)
        } catch (_: ActivityNotFoundException) {
            showToast(tr("На этом устройстве нет распознавания речи", "No speech recognition on this device"))
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        val query = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
        if (request == 1 && result == RESULT_OK && !query.isNullOrBlank()) page("search", query)
    }

    // --- Ссылки и жизненный цикл ----------------------------------------------------------------------

    /** ID видео из ссылки watch?v=, youtu.be/, /shorts/ или /live/. */
    private fun linkedVideo(intent: Intent?): String? {
        val uri = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data?.takeIf { it.isHierarchical } ?: return null
        val path = uri.pathSegments
        val id = uri.getQueryParameter("v")
            ?: if (uri.host == "youtu.be") path.firstOrNull() else path.getOrNull(1).takeIf { path[0] in listOf("shorts", "live", "embed") }
        return id?.takeIf { VIDEO_ID.matches(it) }
    }

    private fun startUrl(intent: Intent?) = linkedVideo(intent)?.let { "$homeUrl#/watch?v=$it" } ?: homeUrl

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val id = linkedVideo(intent) ?: return
        if (pageReady) page("open", id) else web.loadUrl(startUrl(intent))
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
        page("pause")
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onStop() {
        web.onPause()
        super.onStop()
    }

    override fun onDestroy() {
        Downloads.listeners -= onDownload
        main.removeCallbacksAndMessages(null)
        web.destroy()
        super.onDestroy()
    }
}
