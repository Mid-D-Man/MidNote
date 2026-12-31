// Brought to u by MidManStudio
//
// The built-in voice's loop: make a sentence's sound on one thread, play it on another, so the next sentence is being made
// while this one is heard. ReaderCore asks for a piece and, when it starts, for the one after it; this keeps them in order.
// No Android and no sherpa classes in here: tested on a plain JVM (test/NeuralTest.kt).
package com.midmanstudio.midnote

import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class NeuralAudio(val samples: FloatArray, val sampleRate: Int)

/** The model, loaded. NeuralVoice.kt implements it with sherpa-onnx. */
interface NeuralSynth {
    fun synthesize(text: String, sid: Int, speed: Float): NeuralAudio
    fun close()
}

interface NeuralPlayer {
    /** Play to the end, blocking. False when `cancelled` turned true first. */
    fun play(audio: NeuralAudio, pitch: Float, cancelled: () -> Boolean): Boolean

    /** Silence what is playing now. */
    fun stop()
}

interface NeuralEvents {
    fun started(generation: Long, index: Int)
    fun finished(generation: Long, index: Int)
    fun failed(generation: Long, index: Int, message: String)
}

/** How long the last sentence took to make against how long it lasts: the figure that says whether a phone keeps up. */
class NeuralStats(val loadMs: Long, val synthMs: Long, val audioMs: Long)

class NeuralPipeline(
    private val open: () -> NeuralSynth,
    private val player: NeuralPlayer,
    private val events: NeuralEvents,
    private val onStats: (NeuralStats) -> Unit = {},
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 }
) {
    private val making: ExecutorService = Executors.newSingleThreadExecutor()
    private val playing: ExecutorService = Executors.newSingleThreadExecutor()

    /** Bumped by every cut: work from an older epoch is dropped wherever it is. */
    @Volatile
    private var epoch = 0L
    private var closed = false

    // only touched on the `making` thread
    private var synth: NeuralSynth? = null
    private var loadMs = 0L
    private val recent = object : LinkedHashMap<String, NeuralAudio>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, NeuralAudio>?): Boolean = size > KEPT
    }

    @Synchronized
    fun speak(generation: Long, index: Int, text: String, sid: Int, speed: Float, pitch: Float, flush: Boolean) {
        if (closed) return
        if (flush) stop()
        val mine = epoch
        making.execute {
            if (mine != epoch) return@execute
            val audio = try {
                make(text, sid, speed)
            } catch (e: Throwable) { // a missing .so is an Error, not an Exception
                report(mine, generation, index, "The built-in voice could not make the sound (${e.javaClass.simpleName}).")
                return@execute
            }
            if (mine != epoch || playing.isShutdown) return@execute
            playing.execute {
                if (mine != epoch) return@execute
                events.started(generation, index)
                try {
                    if (player.play(audio, pitch) { mine != epoch } && mine == epoch) events.finished(generation, index)
                } catch (e: Throwable) {
                    if (mine == epoch) events.failed(generation, index, "The built-in voice could not play the sound.")
                }
            }
        }
    }

    /** A failure is told in its turn: a sentence that is playing is not cut off because the one after it failed. */
    private fun report(mine: Long, generation: Long, index: Int, message: String) {
        if (playing.isShutdown) return
        playing.execute { if (mine == epoch) events.failed(generation, index, message) }
    }

    private fun make(text: String, sid: Int, speed: Float): NeuralAudio {
        if (text.isBlank()) return NeuralAudio(FloatArray(0), 44100) // nothing but pictures on the line
        val key = "$sid|$speed|$text"
        recent[key]?.let { return it } // pause and resume, or one step back: no second wait
        val voice = synth ?: run {
            val from = clock()
            val v = open()
            loadMs = clock() - from
            synth = v
            v
        }
        val from = clock()
        val audio = voice.synthesize(text, sid, speed)
        onStats(NeuralStats(loadMs, clock() - from, audio.samples.size * 1000L / audio.sampleRate))
        recent[key] = audio
        return audio
    }

    @Synchronized
    fun stop() {
        epoch++
        player.stop()
    }

    /** Let the model go. A sentence being made is finished first (the native code cannot be interrupted). */
    @Synchronized
    fun close() {
        if (closed) return
        closed = true
        stop()
        making.execute {
            synth?.close()
            synth = null
            recent.clear()
        }
        making.shutdown()
        playing.shutdown()
    }

    /** For tests: wait for what has been queued. Only after close(). */
    fun awaitClosed(ms: Long): Boolean = making.awaitTermination(ms, TimeUnit.MILLISECONDS) && playing.awaitTermination(ms, TimeUnit.MILLISECONDS)

    private companion object {
        const val KEPT = 3
    }
}
