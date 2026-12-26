package app.greentube.core

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import java.io.File

fun buildPlayer(context: Context): ExoPlayer = ExoPlayer.Builder(context)
    .setSeekBackIncrementMs(10_000).setSeekForwardIncrementMs(10_000)
    .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
    .setHandleAudioBecomingNoisy(true)
    .setWakeMode(C.WAKE_MODE_LOCAL)
    .build()

fun mediaItem(file: File): MediaItem = MediaItem.Builder().setMediaId(file.path).setUri(Uri.fromFile(file))
    .setMediaMetadata(MediaMetadata.Builder().setTitle(file.nameWithoutExtension.replace(Regex(" \\[[\\w-]{11}]$"), "")).build())
    .build()

/** Плеер скачанного на телефоне: живёт отдельно от экрана, поэтому музыка играет и в фоне. */
@OptIn(UnstableApi::class)
class LocalPlaybackService : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val player = buildPlayer(this)
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                val file = File(player.currentMediaItem?.mediaId ?: return)
                if (!playing) Settings(this@LocalPlaybackService).setPosition(file, if (player.playbackState == Player.STATE_ENDED) 0 else player.currentPosition)
            }
        })
        session = MediaSession.Builder(this, player).setCallback(object : MediaSession.Callback {
            // Адрес файла между экраном и службой не передаётся — восстанавливаем его из mediaId.
            override fun onAddMediaItems(session: MediaSession, controller: MediaSession.ControllerInfo, items: MutableList<MediaItem>): ListenableFuture<MutableList<MediaItem>> =
                if (controller.packageName == packageName) Futures.immediateFuture(items.map { mediaItem(File(it.mediaId)) }.toMutableList())
                else Futures.immediateFailedFuture(SecurityException())
        }).build()
    }

    override fun onGetSession(controller: MediaSession.ControllerInfo) = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        session?.player?.pause()
        stopSelf()
    }

    override fun onDestroy() {
        session?.run { player.release(); release() }
        session = null
        super.onDestroy()
    }

    companion object {
        fun connect(context: Context): ListenableFuture<MediaController> =
            MediaController.Builder(context, SessionToken(context, ComponentName(context, LocalPlaybackService::class.java))).buildAsync()
    }
}
