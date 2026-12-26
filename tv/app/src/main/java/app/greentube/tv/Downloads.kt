package app.greentube.tv

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import android.webkit.CookieManager
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/** Что скачать: [height] — максимальная высота кадра, 0 — только звук. */
data class DownloadTask(val videoId: String, val title: String, val height: Int) {
    val id = "$videoId-$height"
    @Volatile var percent = 0
    @Volatile var cancelled = false
}

/** Очередь скачиваний через встроенные yt-dlp и ffmpeg (по одному за раз — ТВ слабые). */
object Downloads {
    sealed interface Event {
        val task: DownloadTask
        class Progress(override val task: DownloadTask) : Event
        class Done(override val task: DownloadTask) : Event
        class Failed(override val task: DownloadTask, val message: String) : Event
    }

    val active = CopyOnWriteArrayList<DownloadTask>()
    val listeners = CopyOnWriteArrayList<(Event) -> Unit>()

    /** Откуда качать; в отладочной сборке тест подставляет свою страницу. */
    var watchUrl = if (BuildConfig.DEBUG) "" else "https://www.youtube.com/watch?v="

    private const val TAG = "GreenTube"
    private const val UPDATE_INTERVAL = 24 * 60 * 60 * 1000L
    private const val PART_DIR = "part"
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()

    /** @return false, если это видео уже скачивается или идентификатор неверный. */
    fun start(context: Context, task: DownloadTask): Boolean {
        val app = context.applicationContext
        if (!VIDEO_ID.matches(task.videoId) || active.any { it.id == task.id }) return false
        active += task
        ContextCompat.startForegroundService(app, Intent(app, DownloadService::class.java))
        worker.execute {
            val event = try {
                if (!task.cancelled) run(app, task)
                Event.Done(task)
            } catch (e: Throwable) {
                Log.w(TAG, "download failed ${task.id}", e)
                Event.Failed(task, explain(e))
            }
            main.post {
                active -= task
                if (!task.cancelled) emit(event)
                if (active.isEmpty()) app.stopService(Intent(app, DownloadService::class.java))
            }
        }
        return true
    }

    fun cancel(task: DownloadTask) {
        task.cancelled = true
        active -= task
        Api.io.execute { YoutubeDL.getInstance().destroyProcessById(task.id) }
    }

    fun files(context: Context): List<File> = Volume.all(context)
        .flatMap { it.dir.listFiles()?.toList().orEmpty() }
        .filter { it.isFile }
        .sortedByDescending { it.lastModified() }

    private fun emit(event: Event) = listeners.forEach { it(event) }

    private fun run(app: Context, task: DownloadTask) {
        val volume = Volume.current(app) ?: error(tr("нет доступной памяти", "no storage available"))
        YoutubeDL.getInstance().init(app)
        FFmpeg.getInstance().init(app)
        updateYtDlp(app)

        // Качаем во временную папку: в списке загрузок видны только готовые файлы.
        val part = File(volume.dir, "$PART_DIR/${task.id}").apply { deleteRecursively(); mkdirs() }
        val cookies = writeCookies(app)
        try {
            val request = YoutubeDLRequest(watchUrl + task.videoId)
                .addOption("--no-playlist").addOption("--no-mtime")
                .addOption("-P", part.path)
                .addOption("-o", "%(title).80B [%(id)s].%(ext)s")
            if (task.height == 0) {
                request.addOption("-f", "ba[ext=m4a]/ba/b").addOption("-x").addOption("--audio-format", "m4a")
            } else {
                // H.264 до 1080p играет на любом ТВ; для 1440p и 4K у YouTube есть только VP9/AV1.
                request.addOption("-f", "bv*+ba/b")
                    .addOption("-S", "res:${task.height},vcodec:${if (task.height > 1080) "vp9" else "h264"},acodec:aac")
                    .addOption("--merge-output-format", "mp4")
            }
            if (cookies != null) request.addOption("--cookies", cookies.path)

            YoutubeDL.getInstance().execute(request, task.id) { progress, _, _ ->
                val percent = progress.toInt()
                if (percent > task.percent) {
                    task.percent = percent
                    main.post { emit(Event.Progress(task)) }
                }
            }
            val files = part.listFiles()?.filter { it.isFile }.orEmpty()
            if (files.isEmpty()) error(tr("файл не создан", "no file was created"))
            for (file in files) {
                val target = File(volume.dir, file.name)
                target.delete()
                if (!file.renameTo(target)) error(tr("не удалось сохранить файл", "could not save the file"))
                target.setLastModified(System.currentTimeMillis())
            }
        } finally {
            cookies?.delete()
            part.deleteRecursively()
        }
    }

    /** yt-dlp нужно часто обновлять под изменения YouTube: раз в сутки, ошибки не мешают скачиванию. */
    private fun updateYtDlp(app: Context) {
        val settings = Settings(app)
        if (System.currentTimeMillis() - settings.ytDlpCheckedAt < UPDATE_INTERVAL) return
        try {
            YoutubeDL.getInstance().updateYoutubeDL(app)
            settings.ytDlpCheckedAt = System.currentTimeMillis()
        } catch (e: Exception) {
            Log.w(TAG, "yt-dlp update failed", e)
        }
    }

    /** Cookies входа, если они есть в приложении: без входа YouTube иногда отказывает. */
    private fun writeCookies(app: Context): File? {
        val header = CookieManager.getInstance().getCookie("https://www.youtube.com") ?: return null
        if (!header.contains("SAPISID=")) return null
        val lines = header.split("; ").mapNotNull { pair ->
            val name = pair.substringBefore('=')
            if (name.isEmpty()) null else ".youtube.com\tTRUE\t/\tTRUE\t0\t$name\t${pair.substringAfter('=', "")}"
        }
        return File.createTempFile("cookies", ".txt", app.noBackupFilesDir).apply {
            writeText("# Netscape HTTP Cookie File\n" + lines.joinToString("\n") + "\n")
        }
    }

    private fun explain(error: Throwable): String {
        val text = error.message.orEmpty()
        return when {
            Regex("not a bot|LOGIN_REQUIRED|Sign in to confirm").containsMatchIn(text) ->
                tr("YouTube не отдаёт это видео без входа в аккаунт", "YouTube refuses this video without a signed-in account")
            text.contains("No space left") -> tr("закончилось место", "no space left")
            else -> (text.lines().lastOrNull { it.contains("ERROR") } ?: text.lines().firstOrNull().orEmpty())
                .removePrefix("ERROR: ").take(160).ifEmpty { error.javaClass.simpleName }
        }
    }
}

/** Держит приложение живым, пока идёт скачивание, даже если открыть другое. */
class DownloadService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel("downloads", tr("Скачивание", "Downloads"), NotificationManager.IMPORTANCE_LOW))
            Notification.Builder(this, "downloads")
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }
        val notification = builder.setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("GreenTube").setContentText(tr("Идёт скачивание", "Downloading")).build()
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
        ServiceCompat.startForeground(this, 1, notification, type)
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GreenTube:download").apply { acquire(6 * 60 * 60 * 1000L) }
        }
        // Очередь могла закончиться раньше, чем система запустила службу.
        if (Downloads.active.isEmpty()) stopSelf()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        wakeLock?.let { if (it.isHeld) it.release() }
        super.onDestroy()
    }
}
