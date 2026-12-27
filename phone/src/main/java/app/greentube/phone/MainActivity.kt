package app.greentube.phone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RectF
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.greentube.core.*
import org.json.JSONObject
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * GreenTube для телефона: мобильный YouTube с «патчами», зелёная кнопка с панелью, звук в фоне
 * с управлением на экране блокировки, картинка в картинке и скачивание через «Поделиться».
 */
class MainActivity : YouTubeActivity() {
    override var site = "https://m.youtube.com"
    override val homePath = "/"
    override val otherSites = setOf("https://www.youtube.com")

    /** Обычный мобильный Chrome: с пометкой WebView Google не пускает в аккаунт. */
    override val userAgent by lazy { WebSettings.getDefaultUserAgent(this).replace("; wv", "").replace("Version/4.0 ", "") }

    private lateinit var button: ImageView
    private lateinit var session: MediaSession
    private var fullscreen: View? = null
    private var fullscreenDone: WebChromeClient.CustomViewCallback? = null

    private var stopped = false
    private var width = 16
    private var height = 9
    private var art: Pair<String, Bitmap?>? = null

    private val canPip get() = Build.VERSION.SDK_INT >= 26 && packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    private val inPip get() = Build.VERSION.SDK_INT >= 26 && isInPictureInPictureMode

    override fun createWebView() = BackgroundWebView(this) { playing && settings.isOn(Settings.BACKGROUND) }
    override fun createPanel() = Panel(this, sheet = true) { updateButton() }
    private val chrome by lazy { FullscreenClient() }
    override fun createChromeClient(): WebChromeClient = chrome
    override fun videoUrl(id: String) = "$site/watch?v=$id"

    override fun openExternal(uri: Uri) {
        if (uri.scheme == "http" || uri.scheme == "https") launch(Intent(Intent.ACTION_VIEW, uri))
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        addButton()
        if (!started) return
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> zoomToVideo() }
        web.setRendererPriorityPolicyIfSupported()
        web.setOnLongClickListener { onLongPress() }
        PlaybackService.createChannel(this)
        session = MediaSession(this, "GreenTube").apply {
            setCallback(sessionCallback, main)
            setSessionActivity(openApp())
        }
        ContextCompat.registerReceiver(this, controls, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY).apply { addAction(TOGGLE); addAction(NEXT); addAction(PREVIOUS) }, ContextCompat.RECEIVER_NOT_EXPORTED)
        if (state == null) handleShared(intent)
    }

    private fun WebView.setRendererPriorityPolicyIfSupported() {
        if (Build.VERSION.SDK_INT >= 26) setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
    }

    // --- Загрузки ---------------------------------------------------------------------------

    /** Общая папка «Загрузки/GreenTube»: файлы видны в «Галерее» и «Файлах» и остаются после удаления приложения. */
    override fun storages(context: Context): List<Volume> {
        val temp = context.getExternalFilesDir(null)
        val shared = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "GreenTube")
        val allowed = Build.VERSION.SDK_INT > 29 || checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
        return listOfNotNull(
            Volume(shared, tr("Загрузки/GreenTube", "Downloads/GreenTube"), temp).takeIf { allowed },
            context.getExternalFilesDir(Environment.DIRECTORY_MOVIES)?.let { Volume(it, tr("Память приложения", "App storage")) },
        )
    }

    private var waiting: DownloadTask? = null

    override fun startDownload(task: DownloadTask) {
        val wanted = buildList {
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
            if (Build.VERSION.SDK_INT <= 29) add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isEmpty()) return super.startDownload(task)
        waiting = task
        requestPermissions(wanted.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(request: Int, permissions: Array<out String>, results: IntArray) {
        // При отказе тоже качаем: без уведомлений или в память приложения.
        waiting?.let { super.startDownload(it) }
        waiting = null
    }

    /** «Поделиться» → GreenTube: открываем выбор качества для видео из присланного текста. */
    private fun handleShared(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND) return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        val id = Regex("https?://\\S+").findAll(text).firstNotNullOfOrNull { videoIdOf(Uri.parse(it.value)) }
        if (id == null) return showToast(tr("В этом тексте нет ссылки на видео YouTube", "There is no YouTube video link in this text"))
        val title = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
        downloadPage(id, title, null)
        button.visibility = View.GONE
        testLog("share: $id")
    }

    override fun onNewIntent(intent: Intent) {
        // Простое возвращение в приложение полный экран не закрывает, а ссылка и «Поделиться» — да.
        if (intent.action != Intent.ACTION_MAIN) exitFullscreen()
        super.onNewIntent(intent)
        if (started) handleShared(intent)
    }

    /** Удержание ролика в ленте. */
    private fun onLongPress(): Boolean {
        if (web.hitTestResult.type !in listOf(WebView.HitTestResult.SRC_ANCHOR_TYPE, WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE)) return false
        web.requestFocusNodeHref(Handler(Looper.getMainLooper()) { message ->
            val url = message.data.getString("url")?.let(Uri::parse)
            val id = url?.let(::videoIdOf)
            if (id != null) {
                val title = message.data.getString("title")?.trim()?.lines()?.firstOrNull().orEmpty()
                panel.show(title.ifEmpty { tr("Видео", "Video") }, "", listOf(
                    Panel.Item(tr("⬇  Скачать…", "⬇  Download…"), keepOpen = true) { downloadPage(id, title, null) },
                    Panel.Item(tr("▶  Открыть", "▶  Open")) { openVideo(id) },
                    shareItem(id),
                ))
                updateButton()
            }
            true
        }.obtainMessage())
        return true
    }

    private fun shareItem(id: String) = Panel.Item(tr("🔗  Поделиться", "🔗  Share")) {
        launch(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "https://youtu.be/$id"), null))
    }

    // --- Кнопка и панель -----------------------------------------------------------------------

    @SuppressLint("ClickableViewAccessibility")
    private fun addButton() {
        button = ImageView(this).apply {
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(GREEN) }
            setPadding(dp(12), dp(12), dp(12), dp(12))
            elevation = dp(4).toFloat()
            contentDescription = tr("Меню GreenTube", "GreenTube menu")
            setOnClickListener { openPanel() }
        }
        // Кнопку можно перетащить, если она что-то закрывает.
        val slop = ViewConfiguration.get(this).scaledTouchSlop
        var startX = 0f; var startY = 0f; var dragging = false
        button.setOnTouchListener { view, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> { startX = event.rawX - view.translationX; startY = event.rawY - view.translationY; dragging = false }
                MotionEvent.ACTION_MOVE -> {
                    val x = event.rawX - startX; val y = event.rawY - startY
                    if (abs(x - view.translationX) > slop || abs(y - view.translationY) > slop) dragging = true
                    if (dragging) {
                        view.translationX = x.coerceIn(-view.left.toFloat(), (root.width - view.right).toFloat())
                        view.translationY = y.coerceIn(-view.top.toFloat(), (root.height - view.bottom).toFloat())
                    }
                }
                MotionEvent.ACTION_UP -> if (!dragging) view.performClick()
            }
            true
        }
        // Под панелью, но над страницей; выше нижнего меню YouTube.
        root.addView(button, root.indexOfChild(web) + 1, FrameLayout.LayoutParams(dp(48), dp(48), Gravity.BOTTOM or Gravity.END).apply { setMargins(0, 0, dp(14), dp(72)) })
        updateButton()
    }

    private fun updateButton() {
        button.setImageResource(if (videoId != null) R.drawable.download else R.drawable.menu)
        button.visibility = if (panel.isOpen || fullscreen != null || inPip) View.GONE else View.VISIBLE
    }

    override fun openPanel(focus: Int) {
        val id = videoId
        showMenu(buildList {
            if (id != null) {
                add(downloadItem(id)); add(speedItem(1))
                if (canPip) add(Panel.Item(tr("⧉  Картинка в картинке", "⧉  Picture-in-picture")) { enterPip() })
                add(shareItem(id))
            }
            add(downloadsItem())
            add(sleepItem())
            add(Panel.Item(tr("🔄  Обновить страницу", "🔄  Reload page")) { web.reload() })
            add(Panel.Item(tr("🏠  Главная YouTube", "🏠  YouTube home")) { loadHome() })
            add(Panel.Item(tr("⚙  Настройки", "⚙  Settings"), keepOpen = true) { settingsPage(commonToggles() + phoneToggles(), listOf(diagnosticsItem())) })
        }, focus)
        updateButton()
    }

    private fun phoneToggles() = listOfNotNull(
        Settings.BACKGROUND to tr("Звук в фоне и при выключенном экране", "Keep sound in background and with screen off"),
        (Settings.PIP to tr("Маленькое окно при выходе из приложения", "Small window when leaving the app")).takeIf { canPip },
    )

    override fun onSettingsChanged() = updatePip()

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        when {
            panel.isOpen -> panel.back()
            fullscreen != null -> exitFullscreen()
            web.canGoBack() -> web.goBack()
            playing -> moveTaskToBack(true)
            else -> @Suppress("DEPRECATION") super.onBackPressed()
        }
        updateButton()
    }

    // --- Полный экран ---------------------------------------------------------------------------

    private inner class FullscreenClient : ChromeClient() {
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (fullscreen != null) return callback.onCustomViewHidden()
            fullscreen = view
            fullscreenDone = callback
            view.setBackgroundColor(Color.BLACK)
            root.addView(view, root.indexOfChild(panel), FrameLayout.LayoutParams(-1, -1))
            requestedOrientation = if (width >= height) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            bars(false)
            updateButton()
            testLog("fullscreen: on")
        }

        override fun onHideCustomView() {
            val view = fullscreen ?: return
            frozen -= view
            root.removeView(view)
            fullscreen = null
            fullscreenDone = null
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            bars(true)
            updateButton()
            testLog("fullscreen: off")
        }
    }

    private fun exitFullscreen() {
        val done = fullscreenDone ?: return
        chrome.onHideCustomView()
        done.onCustomViewHidden()
    }

    private fun bars(visible: Boolean) {
        WindowCompat.setDecorFitsSystemWindows(window, visible)
        WindowCompat.getInsetsController(window, root).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (visible) show(WindowInsetsCompat.Type.systemBars()) else hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    // --- Картинка в картинке -----------------------------------------------------------------------

    /** Где видео на странице: доли от её размера (x, y, ширина, высота). */
    private var videoRect = RectF(0f, 0f, 1f, 1f)
    private var pipRatio: Rational? = null
    private var pipAuto = false
    /** Закреплённые виды: страница и, если есть, полноэкранное видео. */
    private var frozen = listOf<View>()

    override fun onSiteMessage(message: JSONObject) {
        val rect = message.optJSONArray("rect") ?: return
        val (x, y, w, h) = List(4) { rect.getDouble(it).toFloat() }
        videoRect = RectF(x, y, x + w, y + h)
        zoomToVideo()
    }

    /**
     * Перед маленьким окном закрепляем размер страницы. Если её сжать, YouTube заново верстает
     * всё под крошечный экран и переключает качество, и видео зависает.
     */
    private fun freezePage() {
        if (frozen.isNotEmpty() || web.width == 0) return
        frozen = listOfNotNull(web, fullscreen)
        for (view in frozen) view.layoutParams = FrameLayout.LayoutParams(view.width, view.height, Gravity.TOP or Gravity.START)
    }

    private fun unfreezePage() {
        for (view in frozen) {
            view.layoutParams = FrameLayout.LayoutParams(-1, -1)
            view.scaleX = 1f; view.scaleY = 1f; view.translationX = 0f; view.translationY = 0f
        }
        frozen = emptyList()
    }

    /** Приближаем закреплённую страницу так, чтобы видео заняло всё маленькое окно. */
    private fun zoomToVideo() {
        val view = fullscreen ?: web
        if (view !in frozen || !inPip || root.width == 0) return
        val page = view.layoutParams
        val width = videoRect.width() * page.width
        val height = videoRect.height() * page.height
        if (width < 1 || height < 1) return
        val scale = maxOf(root.width / width, root.height / height)
        view.pivotX = 0f; view.pivotY = 0f
        view.scaleX = scale; view.scaleY = scale
        view.translationX = root.width / 2f - videoRect.centerX() * page.width * scale
        view.translationY = root.height / 2f - videoRect.centerY() * page.height * scale
    }

    private fun pipParams(): PictureInPictureParams? {
        if (Build.VERSION.SDK_INT < 26) return null
        // Система принимает пропорции только от 1:2,39 до 2,39:1.
        val ratio = Rational((width.toDouble() / height).coerceIn(0.42, 2.38).times(20).roundToInt(), 20)
        val auto = playing && settings.isOn(Settings.PIP)
        // У разных качеств пропорции чуть отличаются (426×240 и 1920×1080): лишний раз окно не трогаем.
        if (ratio == pipRatio && auto == pipAuto) return null
        pipRatio = ratio
        pipAuto = auto
        return PictureInPictureParams.Builder().setAspectRatio(ratio).apply {
            if (Build.VERSION.SDK_INT >= 31) setAutoEnterEnabled(auto).setSeamlessResizeEnabled(true)
        }.build()
    }

    private fun updatePip() {
        if (canPip && Build.VERSION.SDK_INT >= 26) pipParams()?.let(::setPictureInPictureParams)
    }

    private fun enterPip() {
        if (Build.VERSION.SDK_INT < 26) return
        updatePip()
        freezePage()
        @Suppress("DEPRECATION") runCatching { enterPictureInPictureMode() }
        main.postDelayed({ if (!inPip) unfreezePage() }, 1500)
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (canPip && Build.VERSION.SDK_INT < 31 && playing && settings.isOn(Settings.PIP)) enterPip()
    }

    override fun onPictureInPictureModeChanged(active: Boolean, config: Configuration) {
        super.onPictureInPictureModeChanged(active, config)
        if (active) panel.close()
        if (active) { freezePage(); zoomToVideo() } else unfreezePage()
        hideToasts = active
        updateButton()
        testLog("pip: $active")
        // Маленькое окно закрыли крестиком.
        if (!active && stopped) { page("pause"); PlaybackService.stop(this) }
    }

    // --- Фон и экран блокировки ----------------------------------------------------------------------

    override fun onStateChanged(message: JSONObject) {
        if (message.optInt("width") > 0 && message.optInt("height") > 0) { width = message.getInt("width"); height = message.getInt("height") }
        updatePip()
        updateButton()
        updateSession((message.optDouble("time", 0.0) * 1000).toLong(), message.optLong("duration") * 1000)
        if (stopped) testLog("background: playing=$playing")
    }

    private fun updateSession(position: Long, duration: Long) {
        val id = videoId
        if (id == null) {
            session.isActive = false
            return PlaybackService.stop(this)
        }
        if (art?.first != id) {
            art = id to null
            Api.io.execute {
                val image = runCatching { Api.thumbnail(id) }.getOrNull() ?: return@execute
                main.post { if (art?.first == id && !isDestroyed) { art = id to image; updateSession(position, duration) } }
            }
        }
        session.setMetadata(MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, videoTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, "GreenTube")
            .putLong(MediaMetadata.METADATA_KEY_DURATION, duration)
            .apply { art?.second?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) } }
            .build())
        session.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SEEK_TO or
                PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS)
            .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, position, if (playing) 1f else 0f)
            .build())
        session.isActive = true
        main.removeCallbacks(dropNotification)
        if (!playing) main.postDelayed(dropNotification, 10 * 60_000L)
        if (settings.isOn(Settings.BACKGROUND)) PlaybackService.show(this, playbackNotification(), start = playing) else PlaybackService.stop(this)
    }

    /** Долгая пауза: служба больше не нужна. */
    private val dropNotification = Runnable { PlaybackService.stop(this) }

    private fun openApp() = PendingIntent.getActivity(this, 0,
        Intent(this, MainActivity::class.java).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), PendingIntent.FLAG_IMMUTABLE)

    private fun playbackNotification(): Notification {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, PlaybackService.CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
        fun action(icon: Int, label: String, code: String) = Notification.Action.Builder(
            android.graphics.drawable.Icon.createWithResource(this, icon), label,
            PendingIntent.getBroadcast(this, 0, Intent(code).setPackage(packageName), PendingIntent.FLAG_IMMUTABLE)).build()
        return builder.setSmallIcon(R.drawable.note).setContentTitle(videoTitle).setContentText("GreenTube")
            .setLargeIcon(art?.second).setContentIntent(openApp()).setVisibility(Notification.VISIBILITY_PUBLIC).setShowWhen(false)
            // До Android 13 кнопки берутся из уведомления, дальше — из состояния плеера.
            .addAction(action(android.R.drawable.ic_media_previous, tr("Назад", "Previous"), PREVIOUS))
            .addAction(if (playing) action(android.R.drawable.ic_media_pause, tr("Пауза", "Pause"), TOGGLE) else action(android.R.drawable.ic_media_play, tr("Играть", "Play"), TOGGLE))
            .addAction(action(android.R.drawable.ic_media_next, tr("Дальше", "Next"), NEXT))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()
    }

    /** Видео поставили на паузу и ушли из приложения, а теперь продолжают из уведомления. */
    private fun wake() { if (stopped) (web as BackgroundWebView).wake() }

    private val sessionCallback = object : MediaSession.Callback() {
        override fun onPlay() { wake(); page("play") }
        override fun onPause() = page("pause")
        override fun onSkipToNext() = page("next")
        override fun onSkipToPrevious() = page("previous")
        override fun onSeekTo(position: Long) = page("seekTo", position / 1000.0)
    }

    /** Кнопки уведомления и отключение наушников. */
    private val controls = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = when (intent.action) {
            TOGGLE -> { wake(); page("toggle") }
            NEXT -> page("next")
            PREVIOUS -> page("previous")
            else -> page("pause")
        }
    }

    override fun onStart() {
        super.onStart()
        stopped = false
    }

    override fun onPause() {
        // Дальше может быть маленькое окно: размер страницы закрепляем до того, как оно сожмётся.
        if (started && canPip && playing && settings.isOn(Settings.PIP)) freezePage()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (!inPip) unfreezePage()
    }

    override fun onStop() {
        stopped = true
        if (started) {
            if (playing && settings.isOn(Settings.BACKGROUND)) {
                if (fullscreen != null) {
                    // Полноэкранное видео рисует сам WebView и при скрытом окне его останавливает.
                    exitFullscreen()
                    wake()
                    page("play")
                }
            } else {
                page("pause")
                web.onPause()
            }
        }
        super.onStop()
    }

    override fun onDestroy() {
        if (started) {
            unregisterReceiver(controls)
            session.release()
            PlaybackService.stop(this)
        }
        super.onDestroy()
    }

    private companion object {
        const val TOGGLE = "app.greentube.phone.TOGGLE"
        const val NEXT = "app.greentube.phone.NEXT"
        const val PREVIOUS = "app.greentube.phone.PREVIOUS"
    }
}
