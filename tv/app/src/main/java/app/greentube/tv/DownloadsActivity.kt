package app.greentube.tv

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import java.io.File

/** «Мои загрузки»: OK — смотреть, удерживать OK или «Меню» — удалить. */
class DownloadsActivity : Activity() {
    private sealed interface Row
    private data object Folder : Row
    private class Running(val task: DownloadTask) : Row
    private class Ready(val file: File) : Row

    private var rows = listOf<Row>()
    private lateinit var list: ListView
    private lateinit var hint: TextView
    private val onEvent: (Downloads.Event) -> Unit = { refresh() }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val title = TextView(this).apply {
            text = tr("Мои загрузки", "My downloads"); textSize = 26f; setTextColor(Color.WHITE)
        }
        hint = TextView(this).apply { textSize = 14f; setTextColor(0xFFAAAAAA.toInt()); setPadding(0, dp(4), 0, dp(12)) }
        list = ListView(this).apply {
            divider = null
            selector = focusBackground()
            isDrawSelectorOnTop = false
            adapter = this@DownloadsActivity.adapter
            setOnItemClickListener { _, _, i, _ -> open(rows[i]) }
            setOnItemLongClickListener { _, _, i, _ -> askDelete(rows[i]); true }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(48), dp(28), dp(48), dp(20))
            addView(title); addView(hint)
            addView(list, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        })
    }

    override fun onResume() {
        super.onResume()
        Downloads.listeners += onEvent
        refresh()
        list.requestFocus()
        if (rows.size > 1) list.setSelection(1)
    }

    override fun onPause() {
        Downloads.listeners -= onEvent
        super.onPause()
    }

    override fun onKeyDown(code: Int, event: KeyEvent): Boolean {
        if (code == KeyEvent.KEYCODE_MENU) {
            rows.getOrNull(list.selectedItemPosition)?.let(::askDelete)
            return true
        }
        return super.onKeyDown(code, event)
    }

    private fun refresh() {
        rows = listOf(Folder) + Downloads.active.map(::Running) + Downloads.files(this).map(::Ready)
        hint.text = if (rows.size == 1) tr(
            "Пока пусто. Включите видео, удерживайте OK на пульте и выберите «Скачать».",
            "Nothing yet. Play a video, hold OK on the remote and choose Download.",
        ) else tr("OK — смотреть · удерживать OK — удалить", "OK — play · hold OK — delete")
        adapter.notifyDataSetChanged()
    }

    private fun open(row: Row) {
        when (row) {
            is Folder -> chooseFolder()
            is Running -> askDelete(row)
            is Ready -> startActivity(Intent(this, PlayerActivity::class.java).putExtra("file", row.file.path))
        }
    }

    private fun chooseFolder() {
        val volumes = Volume.all(this)
        AlertDialog.Builder(this)
            .setTitle(tr("Куда сохранять", "Save to"))
            .setItems(volumes.map { "${it.label} — ${tr("свободно", "free")} ${formatSize(it.free)}" }.toTypedArray()) { _, i ->
                Settings(this).folder = volumes[i].dir.path
                refresh()
            }.show()
    }

    private fun askDelete(row: Row) {
        if (row is Folder) return chooseFolder()
        val name = if (row is Running) row.task.title else (row as Ready).file.nameWithoutExtension
        val action = if (row is Running) tr("Остановить скачивание?", "Stop the download?") else tr("Удалить файл?", "Delete the file?")
        AlertDialog.Builder(this).setTitle(action).setMessage(name)
            .setPositiveButton(if (row is Running) tr("Остановить", "Stop") else tr("Удалить", "Delete")) { _, _ ->
                if (row is Running) Downloads.cancel(row.task)
                if (row is Ready) { row.file.delete(); Settings(this).forget(row.file) }
                refresh()
            }
            .setNegativeButton(tr("Отмена", "Cancel"), null).show()
    }

    private val adapter = object : BaseAdapter() {
        override fun getCount() = rows.size
        override fun getItem(i: Int) = rows[i]
        override fun getItemId(i: Int) = i.toLong()
        override fun getView(i: Int, reuse: View?, parent: ViewGroup): View {
            val view = reuse as? TextView ?: TextView(this@DownloadsActivity).apply {
                textSize = 18f; setTextColor(Color.WHITE); maxLines = 2; setPadding(dp(16), dp(12), dp(16), dp(12))
            }
            view.text = when (val row = rows[i]) {
                is Folder -> Volume.current(this@DownloadsActivity)?.let {
                    "📁 " + tr("Сохранять в: ", "Save to: ") + it.label + " · " + tr("свободно ", "free ") + formatSize(it.free)
                } ?: tr("Нет доступной памяти", "No storage available")
                is Running -> "⬇ ${row.task.percent}% · ${row.task.title}"
                is Ready -> (if (row.file.extension == "m4a") "🎵 " else "▶ ") + row.file.nameWithoutExtension.replace(Regex(" \\[[\\w-]{11}]$"), "") + " · " + formatSize(row.file.length())
            }
            return view
        }
    }
}
