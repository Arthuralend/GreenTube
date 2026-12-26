package app.greentube.core

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.concurrent.Executors

/** Запросы к SponsorBlock и Return YouTube Dislike. */
object Api {
    val io = Executors.newCachedThreadPool()
    private val categories = listOf("sponsor", "selfpromo", "interaction")

    /** В отладочной сборке тест подставляет свой сервер. */
    var sponsorBlock = "https://sponsor.ajay.app"
    var dislikes = "https://returnyoutubedislikeapi.com"

    /** Обложки для экрана блокировки. */
    var thumbnails = if (BuildConfig.DEBUG) "" else "https://i.ytimg.com/vi"

    private fun get(url: String): String? {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 8000
        connection.readTimeout = 8000
        try {
            if (connection.responseCode != 200) return null
            return connection.inputStream.bufferedReader().use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }

    /** Сегменты для пропуска. Сервер видит только 4 знака хэша, а не само видео. */
    fun segments(videoId: String): JSONArray {
        val result = JSONArray()
        val prefix = MessageDigest.getInstance("SHA-256").digest(videoId.toByteArray())
            .joinToString("") { "%02x".format(it) }.take(4)
        val query = URLEncoder.encode(JSONArray(categories).toString(), "UTF-8")
        val videos = JSONArray(get("$sponsorBlock/api/skipSegments/$prefix?categories=$query") ?: return result)
        for (i in 0 until videos.length()) {
            val video = videos.getJSONObject(i)
            if (video.optString("videoID") != videoId) continue
            val list = video.getJSONArray("segments")
            for (j in 0 until list.length()) {
                val item = list.getJSONObject(j)
                if (item.optString("actionType", "skip") != "skip") continue
                val range = item.getJSONArray("segment")
                result.put(JSONObject().put("start", range.getDouble(0)).put("end", range.getDouble(1)).put("category", item.getString("category")))
            }
        }
        return result
    }

    fun thumbnail(videoId: String): Bitmap? =
        URL("$thumbnails/$videoId/hqdefault.jpg").openStream().use(BitmapFactory::decodeStream)

    /** Лайки и дизлайки или null. */
    fun votes(videoId: String): Pair<Long, Long>? {
        val json = JSONObject(get("$dislikes/votes?videoId=$videoId") ?: return null)
        return json.getLong("likes") to json.getLong("dislikes")
    }
}
