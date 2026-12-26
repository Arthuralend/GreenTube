package app.greentube.core

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Панель GreenTube: заголовок и список пунктов с вложенными страницами.
 * На ТВ выезжает справа, на телефоне ([sheet]) — снизу.
 */
@SuppressLint("ViewConstructor")
class Panel(context: Context, private val sheet: Boolean = false, private val onClosed: () -> Unit) : FrameLayout(context) {
    /** [keepOpen] — остаться в панели после выбора (вложенное меню или переключатель). */
    class Item(val label: String, val keepOpen: Boolean = false, val action: () -> Unit)

    private val title = text(20f, Color.WHITE).apply { maxLines = 2 }
    private val subtitle = text(14f, 0xFFAAAAAA.toInt())
    private val items = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private var parentPage: (() -> Unit)? = null

    val isOpen get() = visibility == View.VISIBLE

    init {
        visibility = View.GONE
        setBackgroundColor(0x66000000)
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor((if (sheet) 0xFF202020 else 0xF2181818).toInt())
                if (sheet) context.dp(16).toFloat().let { cornerRadii = floatArrayOf(it, it, it, it, 0f, 0f, 0f, 0f) }
            }
            isClickable = true
            setPadding(context.dp(20), context.dp(24), context.dp(20), context.dp(12))
            addView(title); addView(subtitle)
            addView(ScrollView(context).apply { isFocusable = false; addView(items) },
                (if (sheet) LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT) else LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f)).apply { topMargin = context.dp(12) })
        }
        if (sheet) {
            // Касание мимо панели закрывает её.
            setOnClickListener { close() }
            val width = minOf(context.dp(520), resources.displayMetrics.let { minOf(it.widthPixels, it.heightPixels) })
            addView(column, LayoutParams(width, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { topMargin = context.dp(32) })
        } else {
            addView(column, LayoutParams(context.dp(360), LayoutParams.MATCH_PARENT, Gravity.END))
        }
    }

    private fun text(size: Float, color: Int) = TextView(context).apply { textSize = size; setTextColor(color) }

    /** @param back страница, на которую вернёт «Назад»; null — закрыть панель. */
    fun show(heading: String, note: String, list: List<Item>, focus: Int = 0, back: (() -> Unit)? = null) {
        parentPage = back
        title.text = heading
        setNote(note)
        items.removeAllViews()
        for (item in list) {
            items.addView(text(18f, Color.WHITE).apply {
                text = item.label
                isFocusable = true
                background = context.focusBackground()
                setPadding(context.dp(14), context.dp(11), context.dp(14), context.dp(11))
                setOnClickListener {
                    if (!item.keepOpen) close()
                    item.action()
                }
            })
        }
        visibility = View.VISIBLE
        items.getChildAt(focus.coerceIn(0, list.size - 1))?.requestFocus()
    }

    fun setNote(note: String) {
        subtitle.text = note
        subtitle.visibility = if (note.isEmpty()) View.GONE else View.VISIBLE
    }

    fun close() {
        if (!isOpen) return
        visibility = View.GONE
        onClosed()
    }

    /** «Назад»: предыдущая страница панели или закрыть. */
    fun back() { parentPage?.invoke() ?: close() }

    /** Кнопки пульта, пока панель открыта. */
    fun handleKey(event: KeyEvent, fallback: (KeyEvent) -> Boolean): Boolean {
        when (event.keyCode) {
            KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_MENU -> {
                if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                    if (event.keyCode == KeyEvent.KEYCODE_MENU) close() else back()
                }
                return true
            }
            KeyEvent.KEYCODE_DPAD_RIGHT -> return true
        }
        return fallback(event)
    }
}
