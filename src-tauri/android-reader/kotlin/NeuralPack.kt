// Brought to u by MidManStudio
//
// Getting the voice pack onto the phone: Android's DownloadManager fetches the zip (it carries on with the app closed and
// shows its own notification), then NeuralFiles checks and unpacks it on a thread of ours. The page asks status() once a
// second while it shows the panel; that is also what starts the unpacking, so a download finished while the app was closed
// is picked up the next time the panel opens.
//
// The files live in noBackupFilesDir: in filesDir a pack this size would go past Android's backup quota, and then Android
// backs up nothing of the app at all.
package com.midmanstudio.midnote

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.StatFs
import android.util.Log
import java.io.File
import java.io.FileInputStream

object NeuralPack {
    private const val TAG = "MidNoteVoice"
    private const val PREFS = "midnote_voice"
    private const val ZIP = "midnote-voice.zip"
    private const val NEEDED_BYTES = 400L * 1024L * 1024L // the zip and the unpacked files side by side, with room to spare

    @Volatile
    private var unpacking = false

    @Volatile
    private var unpacked = 0L

    /** The last sentence's timing, as JSON; set by the service. */
    @Volatile
    var stats: String = "null"

    fun dir(context: Context): File = File(context.noBackupFilesDir, "voices/" + NeuralFiles.PACK_ID)

    fun ready(context: Context): Boolean = NeuralVoice.available && NeuralFiles.isInstalled(dir(context))

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun manager(context: Context) = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    private fun zip(context: Context): File = File(context.getExternalFilesDir(null), ZIP)

    private fun setError(context: Context, message: String?) {
        prefs(context).edit().putString("error", message).apply()
    }

    private fun forget(context: Context) {
        val id = prefs(context).getLong("download", -1L)
        if (id >= 0) {
            try {
                manager(context).remove(id) // deletes its file too
            } catch (e: Exception) {
                Log.w(TAG, "remove download", e)
            }
        }
        prefs(context).edit().remove("download").apply()
        zip(context).delete()
    }

    /** Start the download. Returns "" when it started (or is already going), else what stopped it. */
    @Synchronized
    fun download(context: Context): String {
        if (!NeuralVoice.available) return "This build has no built-in voice."
        if (unpacking || ready(context) || prefs(context).getLong("download", -1L) >= 0) return ""
        return try {
            setError(context, null)
            val free = StatFs(context.noBackupFilesDir.absolutePath).availableBytes
            if (free < NEEDED_BYTES) return "Not enough free space: the voice needs about 400 MB while it installs."
            zip(context).delete() // or DownloadManager would save beside it under another name
            val request = DownloadManager.Request(Uri.parse(NeuralFiles.URL))
                .setTitle("MidNote voice")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setDestinationInExternalFilesDir(context, null, ZIP)
            prefs(context).edit().putLong("download", manager(context).enqueue(request)).apply()
            ""
        } catch (e: Exception) {
            Log.e(TAG, "download did not start", e)
            "The download did not start."
        }
    }

    @Synchronized
    fun cancel(context: Context) {
        if (unpacking) return
        forget(context)
        setError(context, null)
    }

    @Synchronized
    fun remove(context: Context) {
        if (unpacking) return
        forget(context)
        setError(context, null)
        stats = "null"
        dir(context).deleteRecursively()
    }

    fun license(context: Context): String {
        return try {
            val d = dir(context)
            File(d, "NOTICE").readText() + "\n\n" + File(d, "LICENSE").readText()
        } catch (e: Exception) {
            ""
        }
    }

    private fun json(state: String, done: Long = 0, total: Long = 0, message: String? = null): String =
        "{\"state\":" + ReaderWire.jsonString(state) + ",\"done\":" + done + ",\"total\":" + total +
            ",\"message\":" + (if (message == null) "null" else ReaderWire.jsonString(message)) + ",\"stats\":" + stats + "}"

    @Synchronized
    fun status(context: Context): String {
        if (!NeuralVoice.available) return json("unsupported")
        if (unpacking) return json("installing", unpacked, NeuralFiles.totalBytes())
        if (ready(context)) return json("ready")
        val id = prefs(context).getLong("download", -1L)
        if (id >= 0) {
            val cursor = try {
                manager(context).query(DownloadManager.Query().setFilterById(id))
            } catch (e: Exception) {
                null
            }
            cursor?.use { c ->
                if (c.moveToFirst()) {
                    fun number(column: String) = c.getLong(c.getColumnIndexOrThrow(column))
                    when (number(DownloadManager.COLUMN_STATUS).toInt()) {
                        DownloadManager.STATUS_SUCCESSFUL -> {
                            unpack(context.applicationContext)
                            return json("installing", 0, NeuralFiles.totalBytes())
                        }
                        DownloadManager.STATUS_FAILED -> {
                            val reason = number(DownloadManager.COLUMN_REASON)
                            val message = if (reason == 404L) "The voice file was not found (404)." else "The download failed (code $reason)."
                            forget(context)
                            setError(context, message)
                            return json("failed", message = message)
                        }
                        else -> return json(
                            "downloading",
                            Math.max(0L, number(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
                            Math.max(0L, number(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                        )
                    }
                }
            }
            forget(context) // the person cancelled it from Android's notification
        }
        val error = prefs(context).getString("error", null)
        return if (error == null) json("none") else json("failed", message = error)
    }

    private fun unpack(context: Context) {
        unpacking = true
        unpacked = 0
        Thread {
            try {
                val target = dir(context)
                target.parentFile?.mkdirs()
                FileInputStream(zip(context)).use { input -> NeuralFiles.unpack(input, target, progress = { unpacked = it }) }
                setError(context, null)
            } catch (e: Throwable) {
                Log.e(TAG, "voice pack not installed", e)
                setError(context, "The voice could not be installed: " + (e.message ?: e.javaClass.simpleName))
            } finally {
                forget(context)
                unpacking = false
            }
        }.start()
    }
}
