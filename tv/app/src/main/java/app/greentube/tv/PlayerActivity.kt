package app.greentube.tv

import android.app.Activity
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import java.io.File

/** Плеер для скачанного: пауза, перемотка, продолжение с того же места. */
@OptIn(UnstableApi::class)
class PlayerActivity : Activity() {
    private lateinit var file: File
    private lateinit var view: PlayerView
    private var player: ExoPlayer? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        file = File(intent.getStringExtra("file") ?: return finish())
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        view = PlayerView(this).apply { controllerShowTimeoutMs = 3000; setShowNextButton(false); setShowPreviousButton(false) }
        setContentView(view)
    }

    override fun onStart() {
        super.onStart()
        if (!::view.isInitialized) return
        player = ExoPlayer.Builder(this).setSeekBackIncrementMs(10_000).setSeekForwardIncrementMs(10_000).build().also {
            view.player = it
            it.addListener(object : Player.Listener {
                override fun onPlayerError(error: PlaybackException) {
                    Toast.makeText(this@PlayerActivity, tr("Этот файл не играет на устройстве", "This device can't play the file"), Toast.LENGTH_LONG).show()
                    finish()
                }
                override fun onPlaybackStateChanged(state: Int) {
                    if (state == Player.STATE_ENDED) finish()
                }
            })
            it.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)), Settings(this).position(file))
            it.prepare()
            it.playWhenReady = true
        }
    }

    override fun onStop() {
        player?.let {
            Settings(this).setPosition(file, if (it.playbackState == Player.STATE_ENDED) 0 else it.currentPosition)
            it.release()
        }
        player = null
        super.onStop()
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
