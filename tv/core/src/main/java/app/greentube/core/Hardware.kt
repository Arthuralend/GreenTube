package app.greentube.core

import android.app.ActivityManager
import android.content.Context
import android.media.MediaCodecList
import android.os.Build

/** Что умеет устройство: от этого зависит, какие форматы видео просить у YouTube. */
object Hardware {
    /** Есть ли аппаратный декодер. Программный на слабом процессоре превращает видео в слайд-шоу. */
    private fun decodes(mime: String) = runCatching {
        MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { info ->
            !info.isEncoder && info.supportedTypes.any { it.equals(mime, true) } &&
                if (Build.VERSION.SDK_INT >= 29) info.isHardwareAccelerated
                else listOf("OMX.google.", "c2.android.", "c2.google.").none { info.name.startsWith(it, true) }
        }
    }.getOrDefault(false)

    val av1 by lazy { decodes("video/av01") }
    val vp9 by lazy { decodes("video/x-vnd.on2.vp9") }

    fun memoryMb(context: Context): Long =
        ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }.totalMem shr 20

    fun glVersion(context: Context): String = context.getSystemService(ActivityManager::class.java).deviceConfigurationInfo.glEsVersion
}
