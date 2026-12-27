package app.greentube.core

import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import java.io.File
import java.util.Locale

val isRussian: Boolean get() = Locale.getDefault().language == "ru"
fun tr(ru: String, en: String) = if (isRussian) ru else en

const val GREEN = 0xFF22C55E.toInt()
val VIDEO_ID = Regex("[\\w-]{11}")

/** Приложение запущено на телевизоре (управление пультом, а не пальцем). */
val Context.isTv: Boolean get() = packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)

fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

/** Фон пункта списка: зелёный, когда на нём фокус пульта. */
fun Context.focusBackground(): StateListDrawable {
    fun shape(color: Int) = GradientDrawable().apply { setColor(color); cornerRadius = dp(8).toFloat() }
    return StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), shape(GREEN))
        addState(intArrayOf(android.R.attr.state_selected), shape(GREEN))
        addState(intArrayOf(android.R.attr.state_pressed), shape(0x4022C55E))
        addState(intArrayOf(), shape(Color.TRANSPARENT))
    }
}

fun formatTime(seconds: Double): String {
    val s = seconds.toLong()
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

fun formatSize(bytes: Long): String =
    if (bytes >= 1L shl 30) "%.1f ".format(bytes / 1073741824.0) + tr("ГБ", "GB") else "${bytes shr 20} " + tr("МБ", "MB")

/** Короткое число: 12345 → «12,3 тыс.». */
fun formatCount(n: Long): String {
    fun short(v: Double) = if (v < 100) "%.1f".format(v).removeSuffix(".0").removeSuffix(",0") else "%.0f".format(v)
    return when {
        n >= 1_000_000 -> short(n / 1e6) + tr(" млн", "M")
        n >= 1_000 -> short(n / 1e3) + tr(" тыс.", "K")
        else -> n.toString()
    }
}

class Settings(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    /** Всё включено, пока не выключили; облегчённый режим — наоборот. */
    fun isOn(key: String) = prefs.getBoolean(key, key != LIGHT)
    fun set(key: String, value: Boolean) = prefs.edit().putBoolean(key, value).apply()

    /** Номер варианта, которым ТВ-версия представляется YouTube. */
    var agent: Int
        get() = prefs.getInt("agent", 0)
        set(value) = prefs.edit().putInt("agent", value).apply()

    /** Выбранное качество видео на ТВ, см. MainActivity. */
    var quality: String
        get() = prefs.getString("quality", "auto")!!
        set(value) = prefs.edit().putString("quality", value).apply()

    /** Приложение заметило, что даже 1080p в H.264 устройству не по силам. */
    var tooHeavy: Boolean
        get() = prefs.getBoolean("tooHeavyH264", false)
        set(value) = prefs.edit().putBoolean("tooHeavyH264", value).apply()

    var folder: String?
        get() = prefs.getString("folder", null)
        set(value) = prefs.edit().putString("folder", value).apply()

    var ytDlpCheckedAt: Long
        get() = prefs.getLong("ytDlpCheckedAt", 0)
        set(value) = prefs.edit().putLong("ytDlpCheckedAt", value).apply()

    fun position(file: File) = prefs.getLong("pos:${file.name}", 0)
    fun setPosition(file: File, ms: Long) = prefs.edit().putLong("pos:${file.name}", ms).apply()
    fun forget(file: File) = prefs.edit().remove("pos:${file.name}").apply()

    companion object {
        const val ADBLOCK = "adblock"
        const val SPONSORBLOCK = "sponsorBlock"
        const val DISLIKES = "dislikes"
        const val BACKGROUND = "background"
        const val PIP = "pip"
        const val LIGHT = "light"
    }
}

/** Папка для загрузок. */
class Volume(val dir: File, val label: String, val temp: File? = null) {
    val free: Long get() = (temp ?: dir).usableSpace

    companion object {
        /** Куда можно сохранять: на ТВ — память и флешки, на телефоне — общая папка «Загрузки». */
        var all: (Context) -> List<Volume> = { emptyList() }

        fun current(context: Context): Volume? {
            val volumes = all(context)
            val chosen = Settings(context).folder
            return volumes.firstOrNull { it.dir.path == chosen } ?: volumes.firstOrNull()
        }
    }
}
