package app.greentube.phone

import android.annotation.SuppressLint
import android.content.Context
import android.view.View
import android.webkit.WebView

/** WebView, который не замечает, что окно скрыто: иначе он останавливает видео вместе со звуком. */
@SuppressLint("ViewConstructor")
class BackgroundWebView(context: Context, private val keepPlaying: () -> Boolean) : WebView(context) {
    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(if (keepPlaying()) View.VISIBLE else visibility)
    }

    /** Продолжить воспроизведение, пока окно скрыто (кнопка в уведомлении). */
    fun wake() {
        onResume()
        super.onWindowVisibilityChanged(View.VISIBLE)
    }
}
