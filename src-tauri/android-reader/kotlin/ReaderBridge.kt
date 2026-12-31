// Brought to u by MidManStudio
//
// The door between MidNote's page and the read-aloud service.
//
//   page -> phone   window.MidNoteReader.start(...) / pause() / resume() / ...   (ReaderBridge, below)
//   phone -> page   window.__midnoteReaderEvent(json)                            (ReaderHub.publish)
//
// ReaderBridge.install(...) is called from MainActivity.onWebViewCreate (src-tauri/android-reader/install.py adds that
// override to the generated MainActivity.kt). The page only ever loads MidNote's own files, so it is the only caller.
package com.midmanstudio.midnote

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.lang.ref.WeakReference
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/** State shared by the bridge (page side) and the service. */
object ReaderHub {
    class Request(
        val id: String,
        val title: String,
        val pieces: List<String>,
        val index: Int,
        val voiceId: String,
        val rate: Float,
        val pitch: Float
    )

    val main = Handler(Looper.getMainLooper())

    @Volatile
    var service: ReaderService? = null

    @Volatile
    private var webView: WeakReference<WebView>? = null

    /** The app's screen, so the page can step back after a "Read aloud" started from another app's text-selection menu. */
    @Volatile
    var activity: WeakReference<Activity>? = null

    @Volatile
    private var lastState: String = ReaderWire.stateJson(ReaderState(ReaderStatus.IDLE, null, "", 0, 0, null))

    private var pending: Request? = null

    fun attach(view: WebView) {
        webView = WeakReference(view)
    }

    fun lastStateJson(): String = lastState

    /** The service asks for the request that started it. The text can be long, so it is not sent inside the Intent. */
    @Synchronized
    fun takePending(): Request? {
        val r = pending
        pending = null
        return r
    }

    /** The voice asked for by a reading that has not started yet, "" when there is none. */
    @Synchronized
    fun pendingVoice(): String = pending?.voiceId ?: ""

    @Synchronized
    private fun setPending(r: Request?) {
        pending = r
    }

    /** Tell the page. Runs the script on the WebView's own thread. */
    fun publish(state: ReaderState) {
        val json = ReaderWire.stateJson(state)
        lastState = json
        deliver(json)
    }

    private fun deliver(json: String) {
        val view = webView?.get() ?: return
        view.post {
            try {
                view.evaluateJavascript(ReaderWire.deliverScript(json), null)
            } catch (e: Exception) {
                Log.w("MidNoteReader", "event not delivered", e)
            }
        }
    }

    /** Start (or restart) a reading. Must be called while the app is on screen: Android 12+ will not start a foreground service from the background. */
    fun start(context: Context, request: Request) {
        setPending(request)
        val intent = Intent(context, ReaderService::class.java).setAction(ReaderService.ACTION_START)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
        } catch (e: Exception) {
            Log.e("MidNoteReader", "service did not start", e)
            setPending(null)
            publish(ReaderState(ReaderStatus.IDLE, null, "", 0, 0, "Android did not let MidNote start reading in the background."))
        }
    }

    /** Run a command on the service's thread; ignored when no reading is going on. */
    fun command(block: (ReaderCore) -> Unit) {
        main.post { service?.command(block) }
    }
}

/**
 * The voice, speed and pitch last used, kept on the phone so a reading that starts without the app's page (the text-selection
 * "Read aloud", src-tauri/android-text-actions) sounds the same as the ones started inside the app.
 */
object ReaderPrefs {
    class Saved(val voiceId: String, val rate: Float, val pitch: Float)

    private const val FILE = "midnote_reader"

    fun remember(context: Context, voiceId: String, rate: Float, pitch: Float) {
        try {
            context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit()
                .putString("voice", voiceId)
                .putFloat("rate", rate)
                .putFloat("pitch", pitch)
                .apply()
        } catch (e: Exception) {
            Log.w("MidNoteReader", "voice settings not remembered", e)
        }
    }

    /** What was last used; the engine's own voice at normal speed and pitch when nothing was. */
    fun load(context: Context): Saved {
        return try {
            val p = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
            Saved(
                p.getString("voice", "") ?: "",
                ReaderWire.parseFloat(p.getFloat("rate", 1.0f).toString(), 1.0f, 0.1f, 4.0f),
                ReaderWire.parseFloat(p.getFloat("pitch", 1.0f).toString(), 1.0f, 0.1f, 4.0f)
            )
        } catch (e: Exception) {
            Saved("", 1.0f, 1.0f)
        }
    }
}

class ReaderBridge(private val context: Context) {

    @JavascriptInterface
    fun available(): String = "1"

    @JavascriptInterface
    fun start(id: String, title: String, pieces: String, index: Int, voiceId: String, rate: String, pitch: String) {
        val list = ReaderWire.parsePieces(pieces)
        if (list.isEmpty()) {
            ReaderHub.publish(ReaderState(ReaderStatus.IDLE, null, "", 0, 0, "There is nothing to read."))
            return
        }
        val rateValue = ReaderWire.parseFloat(rate, 1.0f, 0.1f, 4.0f)
        val pitchValue = ReaderWire.parseFloat(pitch, 1.0f, 0.1f, 4.0f)
        ReaderPrefs.remember(context, voiceId, rateValue, pitchValue)
        ReaderHub.start(context, ReaderHub.Request(id, title, list, index, voiceId, rateValue, pitchValue))
    }

    @JavascriptInterface
    fun pause() = ReaderHub.command { it.pause() }

    @JavascriptInterface
    fun resume() = ReaderHub.command { it.resume() }

    @JavascriptInterface
    fun replay() = ReaderHub.command { it.replay() }

    @JavascriptInterface
    fun stop() = ReaderHub.command { it.stop() }

    @JavascriptInterface
    fun seek(index: Int) = ReaderHub.command { it.seek(index) }

    @JavascriptInterface
    fun next() = ReaderHub.command { it.next() }

    @JavascriptInterface
    fun previous() = ReaderHub.command { it.previous() }

    /** New voice / speed / pitch for the pieces spoken from now on. */
    @JavascriptInterface
    fun settings(voiceId: String, rate: String, pitch: String) {
        val r = ReaderWire.parseFloat(rate, 1.0f, 0.1f, 4.0f)
        val p = ReaderWire.parseFloat(pitch, 1.0f, 0.1f, 4.0f)
        ReaderPrefs.remember(context, voiceId, r, p)
        ReaderHub.main.post { ReaderHub.service?.applySettings(voiceId, r, p) }
    }

    /** Go back to the app the person came from (the text-selection "Read aloud" action): the reading carries on in the service. */
    @JavascriptInterface
    fun sendToBack() {
        ReaderHub.main.post { ReaderHub.activity?.get()?.moveTaskToBack(true) }
    }

    /**
     * Opens the phone's own text-to-speech settings: where voice data is downloaded and the speech engine is chosen. The page's
     * "Get more voices" calls this and reads the voice list again when the person comes back. Returns "1" when a screen opened,
     * "0" when this phone has none of the screens tried (then the page says where to look). The screen is started from the app's
     * own screen (so Back returns to MidNote), on the main thread; this call waits for that, a moment at most.
     */
    @JavascriptInterface
    fun openVoiceSettings(): String {
        val task = FutureTask<Boolean> {
            val activity = ReaderHub.activity?.get()
            var opened = false
            for (action in listOf("com.android.settings.TTS_SETTINGS", Settings.ACTION_SETTINGS)) {
                if (opened) break
                try {
                    val intent = Intent(action)
                    if (activity != null) {
                        activity.startActivity(intent)
                    } else {
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        context.startActivity(intent)
                    }
                    opened = true
                } catch (e: Exception) {
                    Log.w("ReaderBridge", "could not open $action", e)
                }
            }
            opened
        }
        ReaderHub.main.post(task)
        return try {
            if (task.get(2, TimeUnit.SECONDS)) "1" else "0"
        } catch (e: Exception) {
            Log.w("ReaderBridge", "voice settings did not open in time", e)
            "0"
        }
    }

    // the built-in voice's pack (NeuralPack.kt)

    /** {"state":"unsupported|none|downloading|installing|ready|failed","done","total","message","stats"} */
    @JavascriptInterface
    fun neuralStatus(): String = NeuralPack.status(context)

    /** "" when the download started, else why not. */
    @JavascriptInterface
    fun neuralDownload(): String = NeuralPack.download(context)

    @JavascriptInterface
    fun neuralCancel() = NeuralPack.cancel(context)

    @JavascriptInterface
    fun neuralRemove() {
        ReaderHub.command { it.stop() }
        NeuralPack.remove(context)
    }

    /** The licence and notice that came with the installed pack, "" when there is none. */
    @JavascriptInterface
    fun neuralLicense(): String = NeuralPack.license(context)

    /** The last state sent to the page: lets the page catch up after it was paused or reloaded while the service kept reading. */
    @JavascriptInterface
    fun state(): String = ReaderHub.lastStateJson()

    companion object {
        /** Called from MainActivity.onWebViewCreate. */
        fun install(activity: Activity, webView: WebView) {
            ReaderHub.attach(webView)
            ReaderHub.activity = WeakReference(activity)
            webView.addJavascriptInterface(ReaderBridge(activity.applicationContext), "MidNoteReader")
        }
    }
}
