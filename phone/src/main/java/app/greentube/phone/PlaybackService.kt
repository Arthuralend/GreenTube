package app.greentube.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import app.greentube.core.tr

/** Держит приложение живым, пока видео играет в фоне. Уведомление с кнопками готовит MainActivity. */
class PlaybackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        live = true
        val shown = notification ?: NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.note).build()
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
        ServiceCompat.startForeground(this, ID, shown, type)
        if (notification == null) stopSelf()
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) = stopSelf()

    override fun onDestroy() {
        live = false
        super.onDestroy()
    }

    companion object {
        const val CHANNEL = "playback"
        private const val ID = 10
        private var notification: Notification? = null
        private var live = false

        fun createChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= 26) context.getSystemService(NotificationManager::class.java)
                .createNotificationChannel(NotificationChannel(CHANNEL, tr("Воспроизведение", "Playback"), NotificationManager.IMPORTANCE_LOW))
        }

        /** Показать или обновить уведомление. [start] — запустить службу, если она ещё не работает. */
        fun show(context: Context, value: Notification, start: Boolean) {
            val running = notification != null
            if (!running && !start) return
            notification = value
            if (running) {
                context.getSystemService(NotificationManager::class.java).notify(ID, value)
            } else try {
                ContextCompat.startForegroundService(context, Intent(context, PlaybackService::class.java))
            } catch (e: IllegalStateException) {
                // Android 12+ не даёт запускать службу из фона; звук продолжит играть и без неё.
                notification = null
                Log.w("GreenTube", "playback service", e)
            }
        }

        fun stop(context: Context) {
            if (notification == null) return
            notification = null
            // Ещё не запустившуюся службу останавливать нельзя (Android уронит приложение): она остановится сама.
            if (live) context.stopService(Intent(context, PlaybackService::class.java))
        }
    }
}
