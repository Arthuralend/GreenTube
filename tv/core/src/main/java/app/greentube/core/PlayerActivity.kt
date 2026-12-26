package app.greentube.core

import android.app.Activity
import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.ui.PlayerView
import com.google.common.util.concurrent.ListenableFuture
import java.io.File

/**
 * Плеер для скачанного: пауза, перемотка, продолжение с того же места.
 * На ТВ проигрыватель живёт вместе с экраном, на телефоне — в [LocalPlaybackService].
 */
@OptIn(UnstableApi::class)
class PlayerActivity : Activity() {
    private lateinit var file: File
    private lateinit var view: PlayerView
    private var player: Player? = null
    private var connecting: ListenableFuture<MediaController>? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        file = File(intent.getStringExtra("file") ?: return finish())
        val isAudio = file.extension in listOf("m4a", "mp3")
        if (!isAudio) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        view = PlayerView(this).apply {
            controllerShowTimeoutMs = if (isAudio) 0 else 3000
            controllerHideOnTouch = !isAudio
            setShowNextButton(false); setShowPreviousButton(false)
        }
        setContentView(view)
    }

    override fun onStart() {
        super.onStart()
        if (!::view.isInitialized) return
        if (isTv) return play(buildPlayer(this))
        val future = LocalPlaybackService.connect(this)
        connecting = future
        future.addListener({
            // Экран могли закрыть раньше, чем служба ответила.
            if (connecting === future) runCatching { future.get() }.onSuccess(::play).onFailure { finish() }
        }, ContextCompat.getMainExecutor(this))
    }

    private val listener = object : Player.Listener {
        override fun onPlayerError(error: PlaybackException) {
            Toast.makeText(this@PlayerActivity, tr("Этот файл не играет на устройстве", "This device can't play the file"), Toast.LENGTH_LONG).show()
            finish()
        }
        override fun onPlaybackStateChanged(state: Int) {
            if (state == Player.STATE_ENDED) finish()
        }
        override fun onVideoSizeChanged(size: VideoSize) {
            if (!isTv && size.width > size.height) requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
    }

    private fun play(p: Player) {
        player = p
        view.player = p
        p.addListener(listener)
        // Этот файл уже играет в фоне — просто показываем его.
        if (p.currentMediaItem?.mediaId == file.path && p.playbackState in listOf(Player.STATE_READY, Player.STATE_BUFFERING)) {
            if (p.videoSize.width > p.videoSize.height) listener.onVideoSizeChanged(p.videoSize)
            return
        }
        p.setMediaItem(mediaItem(file), Settings(this).position(file))
        p.prepare()
        p.playWhenReady = true
    }

    override fun onStop() {
        val p = player
        if (p is MediaController) {
            if (!Settings(this).isOn(Settings.BACKGROUND)) p.pause()
        } else if (p != null) {
            Settings(this).setPosition(file, if (p.playbackState == Player.STATE_ENDED) 0 else p.currentPosition)
        }
        p?.removeListener(listener)
        if (::view.isInitialized) view.player = null
        connecting?.let(MediaController::releaseFuture) ?: p?.release()
        connecting = null
        player = null
        super.onStop()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // «Назад» закрывает плеер, а звук в фоне остаётся только при сворачивании приложения.
        player?.pause()
        @Suppress("DEPRECATION") super.onBackPressed()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val p = player
        // Пока панель плеера скрыта, стрелки сразу перематывают, OK — пауза.
        if (p != null && !view.isControllerFullyVisible) when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> {
                if (event.action == KeyEvent.ACTION_DOWN) when (event.keyCode) {
                    KeyEvent.KEYCODE_DPAD_LEFT -> p.seekBack()
                    KeyEvent.KEYCODE_DPAD_RIGHT -> p.seekForward()
                    else -> if (event.repeatCount == 0) { if (p.isPlaying) p.pause() else p.play(); view.showController() }
                }
                return true
            }
        }
        return view.dispatchKeyEvent(event) || super.dispatchKeyEvent(event)
    }
}
