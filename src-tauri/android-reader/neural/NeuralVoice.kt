// Brought to u by MidManStudio
//
// The real engine: Supertonic 3 through sherpa-onnx. install.py copies this file into the app only when it also got the
// native libraries; otherwise NeuralVoiceStub.kt takes its place.
package com.midmanstudio.midnote

import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig
import java.io.File

object NeuralVoice {
    val available: Boolean = true

    /** 4 synthesis steps: fewer drops words (2 is unusable), more costs time the A13 does not have. */
    private const val STEPS = 4

    fun open(dir: File): NeuralSynth {
        fun path(name: String) = File(dir, name).absolutePath
        val model = OfflineTtsModelConfig(
            supertonic = OfflineTtsSupertonicModelConfig(
                durationPredictor = path("duration_predictor.int8.onnx"),
                textEncoder = path("text_encoder.int8.onnx"),
                vectorEstimator = path("vector_estimator.int8.onnx"),
                vocoder = path("vocoder.int8.onnx"),
                ttsJson = path("tts.json"),
                unicodeIndexer = path("unicode_indexer.bin"),
                voiceStyle = path("voice.bin")
            ),
            numThreads = Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors())),
            provider = "cpu"
        )
        val tts = OfflineTts(config = OfflineTtsConfig(model = model))
        return object : NeuralSynth {
            override fun synthesize(text: String, sid: Int, speed: Float): NeuralAudio {
                val audio = tts.generateWithConfig(text, GenerationConfig(sid = sid, speed = speed, numSteps = STEPS, extra = mapOf("lang" to "en")))
                check(audio.samples.isNotEmpty()) { "no sound came out" }
                return NeuralAudio(audio.samples, audio.sampleRate)
            }

            override fun close() = tts.release()
        }
    }
}
