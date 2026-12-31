// Brought to u by MidManStudio
//
// The voice pack: what is in it, how it is checked and unpacked, and how its voices are named. No Android classes: tested on a
// plain JVM (test/NeuralTest.kt). The model is Supertonic 3 (OpenRAIL-M), int8 files as packaged by sherpa-onnx.
//
// EVERY model file is checked against its sha256 before it is ever loaded: given a damaged voice file, the native library
// calls exit(), which takes the whole app with it.
//
// build_voice_pack.py reads the pins below to build the release asset, so this is the one place they are written.
package com.midmanstudio.midnote

import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream

class Pin(val name: String, val size: Long, val sha256: String)

object NeuralFiles {
    const val PACK_ID = "supertonic3-v1"
    const val URL = "https://github.com/Mid-D-Man/MidNote/releases/download/voice-supertonic3-v1/midnote-voice-supertonic3-v1.zip"
    const val MARKER = "installed"
    private const val TEXT_LIMIT = 200_000L

    val FILES = listOf(
        Pin("duration_predictor.int8.onnx", 3700147L, "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db"),
        Pin("text_encoder.int8.onnx", 36416150L, "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff"),
        Pin("vector_estimator.int8.onnx", 78400833L, "20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd"),
        Pin("vocoder.int8.onnx", 25991073L, "e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152"),
        Pin("tts.json", 8253L, "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09"),
        Pin("unicode_indexer.bin", 262144L, "8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30"),
        Pin("voice.bin", 517168L, "67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8")
    )

    /** Travel with the model: its licence, and the note saying which files were changed. */
    val TEXTS = listOf("LICENSE", "NOTICE")

    fun totalBytes(files: List<Pin> = FILES): Long = files.sumOf { it.size }

    fun isInstalled(dir: File, files: List<Pin> = FILES): Boolean =
        File(dir, MARKER).isFile && files.all { File(dir, it.name).length() == it.size } && TEXTS.all { File(dir, it).isFile }

    /**
     * Unpack `input` (the pack's zip) into `target`, checking every file. It is built next to `target` and moved there only
     * when all of it is right; anything else throws and leaves nothing behind.
     */
    fun unpack(input: InputStream, target: File, files: List<Pin> = FILES, progress: (Long) -> Unit = {}) {
        val partial = File(target.parentFile, target.name + ".partial")
        partial.deleteRecursively()
        require(partial.mkdirs()) { "could not make " + partial.name }
        try {
            val seen = HashSet<String>()
            var done = 0L
            val buffer = ByteArray(64 * 1024)
            ZipInputStream(input.buffered()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    val pin = files.firstOrNull { it.name == entry.name }
                    // only the names we know: an entry such as "../x" is never written anywhere
                    require(pin != null || entry.name in TEXTS) { "unexpected file in the voice pack: " + entry.name.take(60) }
                    require(seen.add(entry.name)) { "file twice in the voice pack: " + entry.name }
                    val limit = pin?.size ?: TEXT_LIMIT
                    val digest = MessageDigest.getInstance("SHA-256")
                    var size = 0L
                    FileOutputStream(File(partial, entry.name)).use { out ->
                        while (true) {
                            val n = zip.read(buffer)
                            if (n < 0) break
                            size += n
                            require(size <= limit) { entry.name + " is larger than it should be" }
                            digest.update(buffer, 0, n)
                            out.write(buffer, 0, n)
                            done += n
                            progress(done)
                        }
                    }
                    if (pin != null) {
                        val sha = digest.digest().joinToString("") { "%02x".format(it) }
                        require(size == pin.size && sha == pin.sha256) { pin.name + " is damaged (checksum)" }
                    }
                }
            }
            val missing = (files.map { it.name } + TEXTS).filter { it !in seen }
            require(missing.isEmpty()) { "the voice pack is missing " + missing.joinToString(", ") }
            File(partial, MARKER).writeText(PACK_ID)
            target.deleteRecursively()
            require(partial.renameTo(target)) { "could not move the voice into place" }
        } finally {
            partial.deleteRecursively()
        }
    }
}

/** Voice ids are "supertonic:0" to "supertonic:9": speakers 0-4 are female, 5-9 male (checked by their pitch). */
object NeuralIds {
    const val PREFIX = "supertonic:"
    const val VOICES = 10

    fun speaker(voiceId: String): Int? {
        if (!voiceId.startsWith(PREFIX)) return null
        val n = voiceId.substring(PREFIX.length).toIntOrNull() ?: return null
        return if (n in 0 until VOICES) n else null
    }

    /** The app's speed setting as the model's: 1.05 is the model's own natural pace, and far from it speech falls apart. */
    fun speed(rate: Float): Float = Math.max(0.7f, Math.min(2.0f, rate * 1.05f))
}
