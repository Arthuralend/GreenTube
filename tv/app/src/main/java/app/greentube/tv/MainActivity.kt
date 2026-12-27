package app.greentube.tv

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.SystemClock
import android.speech.RecognizerIntent
import android.view.KeyEvent
import android.webkit.WebView
import android.widget.FrameLayout
import app.greentube.core.*
import org.json.JSONObject

/**
 * Настоящая ТВ-версия YouTube (youtube.com/tv) с «патчами» GreenTube.
 * Страница отвечает за видео и ленты, приложение — за пульт, панель и скачивание.
 */
class MainActivity : YouTubeActivity() {
    override var site = "https://www.youtube.com"
    override val homePath = "/tv"
    override val userAgent get() = USER_AGENTS[agent]

    /** «Авто» — 1080p; на слабых приставках 50–60 кадров/с только в 720p, а где 1080p уже тормозило — всё в 720p. */
    private val autoQuality get() = if (settings.tooHeavy) "720" else if (Hardware.isWeak(this)) "1080light" else "1080"
    private val quality get() = settings.quality.takeIf { it != "auto" } ?: autoQuality

    // Видео рисуется в разрешении интерфейса: всё, что выше, только нагружает приставку.
    override val maxVideoHeight get() = if (quality == "720") 720 else maxOf(1080, resources.displayMetrics.heightPixels)
    override val maxSmoothHeight get() = if (quality == "1080light") 720 else maxVideoHeight
    override val preferH264 get() = quality != "1080vp9"

    private fun qualityLabel(value: String) = when (value) {
        "720" -> "720p (H.264)"
        "1080" -> "1080p (H.264)"
        "1080vp9" -> "1080p (VP9)"
        "1080light" -> tr("1080p (H.264), а 50–60 кадров/с — в 720p", "1080p (H.264), 50–60 fps in 720p")
        else -> tr("Авто: ", "Auto: ") + if (autoQuality == "720") "720p" else "1080p"
    }

    private fun qualityPage() {
        val options = listOf("auto", "1080", "1080light", "720", "1080vp9")
        panel.show(tr("Качество видео", "Video quality"), tr("Если видео тормозит, выберите 720p", "Choose 720p if video stutters"), options.map { value ->
            Panel.Item(qualityLabel(value) + if (value == settings.quality) "  ✓" else "") {
                settings.quality = value
                // Заново выбрали «Авто» — пробуем ещё раз с начала.
                if (value == "auto") settings.tooHeavy = false
                applyConfig()
                web.reload()
                showToast(tr("Качество видео: ", "Video quality: ") + qualityLabel(value))
            }
        }, focus = options.indexOf(settings.quality), back = { openPanel() })
    }

    override fun onSiteMessage(message: JSONObject) {
        if (message.getString("type") != "tooHeavy" || settings.quality != "auto" || settings.tooHeavy) return
        settings.tooHeavy = true
        applyConfig()
        showToast(tr("Приставка не успевает за 1080p, перехожу на 720p. Вернуть: Настройки → Качество видео", "This box can't keep up with 1080p, switching to 720p. Change it in Settings → Video quality"), 8000)
    }

    private val agent get() = settings.agent.coerceIn(USER_AGENTS.indices)
    private var triedAgents = 0

    override fun createPanel() = Panel(this) { web.requestFocus() }
    override fun videoUrl(id: String) = "$site$homePath#/watch?v=$id"
    override fun openVideo(id: String) = if (pageReady) page("open", id) else super.openVideo(id)

    /** Внутренняя память и флешки/SD-карты. */
    override fun storages(context: Context) = context.getExternalFilesDirs(Environment.DIRECTORY_MOVIES)
        .filterNotNull()
        .filter { Environment.getExternalStorageState(it) == Environment.MEDIA_MOUNTED }
        .mapIndexed { i, dir ->
            Volume(dir, if (i == 0) tr("Память устройства", "Device storage") else tr("Внешний накопитель $i", "External drive $i"))
        }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        // Страница непрозрачная: фон окна под ней — лишняя работа для слабого видеочипа.
        window.setBackgroundDrawable(null)
    }

    override fun createWebView(): WebView {
        if (BuildConfig.DEBUG && intent.hasExtra("light")) settings.set(Settings.LIGHT, intent.getStringExtra("light") == "1")
        return super.createWebView().also(::resizePage)
    }

    override fun onSettingsChanged() {
        // Масштаб страницы WebView выбирает при загрузке, поэтому новый размер требует перезагрузки.
        if (resizePage(web)) web.reload()
    }

    /**
     * Облегчённый режим: страница рисуется в 720p и растягивается на экран, это в 2,25 раза меньше
     * точек. Вёрстка остаётся прежней (1920 точек в ширину).
     */
    private fun resizePage(view: WebView): Boolean {
        val screen = resources.displayMetrics
        val light = settings.isOn(Settings.LIGHT) && screen.widthPixels > 1280
        val width = if (light) 1280 else -1
        if (view.layoutParams?.width == width) return false
        view.layoutParams = FrameLayout.LayoutParams(width, if (light) 1280 * screen.heightPixels / screen.widthPixels else -1)
        view.pivotX = 0f; view.pivotY = 0f
        val scale = if (light) screen.widthPixels / 1280f else 1f
        view.scaleX = scale; view.scaleY = scale
        return true
    }

    override fun onPageLoaded(uri: Uri) {
        // Вместо ТВ-интерфейса пришёл обычный сайт — представляемся другим телевизором.
        if (uri.host?.endsWith("youtube.com") == true && uri.path?.startsWith("/tv") != true && triedAgents < USER_AGENTS.size - 1) {
            triedAgents++
            switchAgent()
        }
    }

    private fun switchAgent() {
        settings.agent = (agent + 1) % USER_AGENTS.size
        web.settings.userAgentString = userAgent
        loadHome()
    }

    override fun onPause() {
        if (started) page("pause")
        super.onPause()
    }

    override fun onStop() {
        web.onPause()
        super.onStop()
    }

    override fun openPanel(focus: Int) {
        val id = videoId
        showMenu(buildList {
            if (id != null) { add(downloadItem(id)); add(speedItem(1)) }
            add(downloadsItem())
            if (voiceIntent().resolveActivity(packageManager) != null) add(Panel.Item(tr("🎤  Голосовой поиск", "🎤  Voice search")) { voiceSearch() })
            add(sleepItem())
            add(Panel.Item(tr("⚙  Настройки", "⚙  Settings"), keepOpen = true) {
                val mode = Panel.Item(tr("Режим интерфейса: ", "Interface mode: ") + "${agent + 1} / ${USER_AGENTS.size}") { switchAgent() }
                val quality = Panel.Item(tr("Качество видео: ", "Video quality: ") + qualityLabel(settings.quality), keepOpen = true) { qualityPage() }
                settingsPage(commonToggles() + (Settings.LIGHT to tr("Облегчённый режим для слабых приставок", "Light mode for slow boxes")), listOf(quality, mode, diagnosticsItem()))
            })
            add(Panel.Item(tr("🏠  Главная YouTube", "🏠  YouTube home")) { loadHome() })
            add(Panel.Item(tr("✕  Выйти", "✕  Exit")) { finish() })
        }, focus)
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
}

/** ТВ-версию YouTube отдаёт только «телевизорам». Если первый вариант не подошёл, пробуем следующий. */
private val USER_AGENTS = listOf(
    "Mozilla/5.0 (PS4; Leanback Shell) Cobalt/26.lts.0-qa; compatible; GreenTube/${BuildConfig.VERSION_NAME}",
    "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36",
    "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.5359.211 Safari/537.36 WebAppManager",
)
