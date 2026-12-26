package app.greentube.tv

import android.content.Context
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Environment
import java.io.File
import java.util.Locale

val isRussian: Boolean get() = Locale.getDefault().language == "ru"
fun tr(ru: String, en: String) = if (isRussian) ru else en

const val GREEN = 0xFF22C55E.toInt()
val VIDEO_ID = Regex("[\\w-]{11}")

fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

/** Фон пункта списка: зелёный, когда на нём фокус пульта. */
fun Context.focusBackground(): StateListDrawable {
    fun shape(color: Int) = GradientDrawable().apply { setColor(color); cornerRadius = dp(8).toFloat() }
    return StateListDrawable().apply {
        addState(intArrayOf(android.R.attr.state_focused), shape(GREEN))
        addState(intArrayOf(android.R.attr.state_selected), shape(GREEN))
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

    fun isOn(key: String) = prefs.getBoolean(key, true)
    fun set(key: String, value: Boolean) = prefs.edit().putBoolean(key, value).apply()

    /** Какой из [USER_AGENTS] открывает ТВ-интерфейс на этом устройстве. */
    var agent: Int
        get() = prefs.getInt("agent", 0).coerceIn(USER_AGENTS.indices)
        set(value) = prefs.edit().putInt("agent", value).apply()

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

        /** ТВ-версию YouTube отдаёт только «телевизорам». Если первый вариант не подошёл, пробуем следующий. */
        val USER_AGENTS = listOf(
            "Mozilla/5.0 (PS4; Leanback Shell) Cobalt/26.lts.0-qa; compatible; GreenTube/${BuildConfig.VERSION_NAME}",
            "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36",
            "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.5359.211 Safari/537.36 WebAppManager",
        )
    }
}

/** Папка для загрузок: внутренняя память или флешка/SD-карта. */
class Volume(val dir: File, val label: String) {
    val free: Long get() = dir.usableSpace

    companion object {
        fun all(context: Context): List<Volume> = context.getExternalFilesDirs(Environment.DIRECTORY_MOVIES)
            .filterNotNull()
            .filter { Environment.getExternalStorageState(it) == Environment.MEDIA_MOUNTED }
            .mapIndexed { i, dir ->
                Volume(dir, if (i == 0) tr("Память устройства", "Device storage") else tr("Внешний накопитель $i", "External drive $i"))
            }

        fun current(context: Context): Volume? {
            val volumes = all(context)
            val chosen = Settings(context).folder
            return volumes.firstOrNull { it.dir.path == chosen } ?: volumes.firstOrNull()
        }
    }
}
