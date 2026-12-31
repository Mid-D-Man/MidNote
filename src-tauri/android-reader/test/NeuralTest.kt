// Brought to u by MidManStudio
//
// Tests for NeuralText.kt, NeuralPipeline.kt and NeuralFiles.kt. Plain Kotlin, no Android:
//   kotlinc ../kotlin/NeuralText.kt ../kotlin/NeuralPipeline.kt ../kotlin/NeuralFiles.kt NeuralTest.kt -include-runtime -d t.jar && java -jar t.jar
package com.midmanstudio.midnote

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.system.exitProcess

var passed = 0
var failed = 0

fun check(name: String, ok: Boolean, detail: String = "") {
    if (ok) passed++ else {
        failed++
        println("FAIL $name $detail")
    }
}

fun said(input: String, expected: String) {
    val got = NeuralText.prepare(input)
    check("text: $input", got == expected, "-> \"$got\"")
}

fun textTests() {
    said("It costs \$5.50.", "It costs five dollars fifty cents.")
    said("₦5,000 only", "five thousand naira only")
    said("\$1 and £0.01", "one dollar and one penny")
    said("raised \$1.5m today", "raised one point five million dollars today")
    said("Meet at 12:30pm", "Meet at twelve thirty p m")
    said("at 9:05 am and 14:00", "at nine oh five a m and fourteen hundred")
    said("3rd May 2026", "third May twenty twenty six")
    said("the 21st, the 40th", "the twenty first, the fortieth")
    said("in 1905 and 2005", "in nineteen oh five and two thousand five")
    said("50% off", "fifty percent off")
    said("pi is 3.14", "pi is three point one four")
    said("Call 08031234567", "Call zero eight zero three one two three four five six seven")
    said("A13 and 3D", "A thirteen and three D")
    said("done ✅ 😀 ok", "done ok")
    said("-5 degrees", "minus five degrees")
    said("pages 3-5", "pages three to five")
    said("2+2=4 & more", "two plus two equals four and more")
    said("1,234,567", "one million two hundred thirty four thousand five hundred sixty seven")
    said("😀", "")
    said("plain words stay.", "plain words stay.")
    said("version 1.2.3", "version one point two point three")

    // no digit ever reaches the model, and nothing throws, whatever the text
    val alphabet = "0123456789012345 .,:-+%$£€₦/abmkstndr\n&="
    val random = java.util.Random(7)
    var leftovers = ""
    repeat(20000) {
        val s = (0 until 1 + random.nextInt(30)).map { alphabet[random.nextInt(alphabet.length)] }.joinToString("")
        val out = try {
            NeuralText.prepare(s)
        } catch (e: Exception) {
            "threw ${e.javaClass.simpleName} 0"
        }
        if (out.any { it.isDigit() } && leftovers.isEmpty()) leftovers = "\"$s\" -> \"$out\""
    }
    check("no digits left, nothing throws (20000 random lines)", leftovers.isEmpty(), leftovers)
    check("a very long number is read out", NeuralText.prepare("9".repeat(60)).startsWith("nine nine"))
}

class FakePlayer : NeuralPlayer {
    @Volatile
    var hold = false
    val playing = CountDownLatch(1)
    override fun play(audio: NeuralAudio, pitch: Float, cancelled: () -> Boolean): Boolean {
        playing.countDown()
        while (hold && !cancelled()) Thread.sleep(2)
        return !cancelled()
    }

    override fun stop() {}
}

class Log : NeuralEvents {
    val lines: MutableList<String> = Collections.synchronizedList(ArrayList<String>())
    override fun started(generation: Long, index: Int) {
        lines.add("start$index")
    }

    override fun finished(generation: Long, index: Int) {
        lines.add("done$index")
    }

    override fun failed(generation: Long, index: Int, message: String) {
        lines.add("fail$index")
    }

    fun waitFor(line: String): Boolean {
        for (i in 0 until 500) {
            if (line in lines) return true
            Thread.sleep(2)
        }
        return false
    }
}

class FakeSynth(val gate: CountDownLatch? = null) : NeuralSynth {
    val made: MutableList<String> = Collections.synchronizedList(ArrayList<String>())

    @Volatile
    var closed = false
    val entered = CountDownLatch(1)
    override fun synthesize(text: String, sid: Int, speed: Float): NeuralAudio {
        entered.countDown()
        gate?.await(2, TimeUnit.SECONDS)
        if (text == "bad") throw IllegalStateException("no")
        made.add(text)
        return NeuralAudio(FloatArray(441), 44100)
    }

    override fun close() {
        closed = true
    }
}

fun NeuralPipeline.say(index: Int, text: String, flush: Boolean) = speak(1, index, text, 0, 1f, 1f, flush)

fun pipelineTests() {
    run {
        val synth = FakeSynth()
        val log = Log()
        val stats = ArrayList<NeuralStats>()
        val p = NeuralPipeline({ synth }, FakePlayer(), log, { stats.add(it) })
        p.say(0, "one", true)
        p.say(1, "two", false)
        log.waitFor("done1")
        check("sentences play in order", log.lines == listOf("start0", "done0", "start1", "done1"), log.lines.toString())
        check("timing is reported", stats.size == 2 && stats[0].audioMs == 10L, "${stats.size}")
        p.say(0, "one", true)
        log.waitFor("done0")
        Thread.sleep(20)
        check("a sentence just heard is not made again", synth.made == listOf("one", "two"), synth.made.toString())
        p.say(2, "", true)
        check("a line with nothing to say still finishes", log.waitFor("done2") && synth.made.size == 2)
        p.close()
        check("closing ends the threads", p.awaitClosed(2000))
        check("closing lets the model go", synth.closed)
        p.say(3, "late", true)
        Thread.sleep(20)
        check("nothing happens after close", "start3" !in log.lines)
    }
    run {
        val log = Log()
        val player = FakePlayer().apply { hold = true }
        val p = NeuralPipeline({ FakeSynth() }, player, log)
        p.say(0, "one", true)
        player.playing.await(2, TimeUnit.SECONDS)
        p.say(1, "two", false)
        p.stop()
        Thread.sleep(80)
        check("stop: the cut sentence does not report done, the queued one never starts", log.lines == listOf("start0"), log.lines.toString())
        p.close()
        p.awaitClosed(2000)
    }
    run {
        val gate = CountDownLatch(1)
        val log = Log()
        val synth = FakeSynth(gate)
        val p = NeuralPipeline({ synth }, FakePlayer(), log)
        p.say(0, "one", true)
        synth.entered.await(2, TimeUnit.SECONDS)
        p.say(5, "five", true) // a seek while the first is still being made
        gate.countDown()
        log.waitFor("done5")
        check("a seek drops what was being made", log.lines == listOf("start5", "done5"), log.lines.toString())
        p.close()
        p.awaitClosed(2000)
    }
    run {
        val log = Log()
        val player = FakePlayer().apply { hold = true }
        val p = NeuralPipeline({ FakeSynth() }, player, log)
        p.say(0, "one", true)
        player.playing.await(2, TimeUnit.SECONDS)
        p.say(1, "bad", false)
        Thread.sleep(50)
        check("the next sentence failing does not cut the one playing", log.lines == listOf("start0"), log.lines.toString())
        player.hold = false
        log.waitFor("fail1")
        check("and is told in its turn", log.lines == listOf("start0", "done0", "fail1"), log.lines.toString())
        p.close()
        p.awaitClosed(2000)
    }
    run {
        val log = Log()
        val p = NeuralPipeline({ throw UnsatisfiedLinkError("no lib") }, FakePlayer(), log)
        p.say(0, "one", true)
        check("a missing native library is a message, not a crash", log.waitFor("fail0"))
        p.close()
        p.awaitClosed(2000)
    }
}

fun zipOf(entries: List<Pair<String, ByteArray>>): ByteArray {
    val out = ByteArrayOutputStream()
    ZipOutputStream(out).use { z ->
        for ((name, data) in entries) {
            z.putNextEntry(ZipEntry(name))
            z.write(data)
            z.closeEntry()
        }
    }
    return out.toByteArray()
}

fun pin(name: String, data: ByteArray) =
    Pin(name, data.size.toLong(), MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) })

fun fileTests() {
    val root = File.createTempFile("voice", "").apply { delete(); mkdirs() }
    val model = ByteArray(200_000) { (it % 251).toByte() }
    val pins = listOf(pin("a.onnx", model), pin("voice.bin", "v".toByteArray()))
    val good = listOf("a.onnx" to model, "voice.bin" to "v".toByteArray(), "LICENSE" to "l".toByteArray(), "NOTICE" to "n".toByteArray())
    val target = File(root, "voices/pack")
    target.parentFile.mkdirs()

    fun install(entries: List<Pair<String, ByteArray>>): String = try {
        NeuralFiles.unpack(ByteArrayInputStream(zipOf(entries)), target, pins)
        ""
    } catch (e: Exception) {
        e.message ?: "error"
    }

    fun refused(name: String, entries: List<Pair<String, ByteArray>>, why: String) {
        target.deleteRecursively()
        val m = install(entries)
        check("pack refused: $name", why in m, m)
        check("pack refused leaves nothing: $name", !target.exists() && target.parentFile.list()!!.isEmpty(), target.parentFile.list()!!.toList().toString())
    }

    check("a good pack installs", install(good) == "" && NeuralFiles.isInstalled(target, pins))
    check("its files are the files", File(target, "a.onnx").readBytes().contentEquals(model))
    check("installing again replaces it", install(good) == "" && NeuralFiles.isInstalled(target, pins))
    File(target, "a.onnx").writeBytes(ByteArray(10))
    check("a cut-short file is not 'installed'", !NeuralFiles.isInstalled(target, pins))

    val changed = model.copyOf().also { it[5] = 99 }
    refused("a changed byte", listOf("a.onnx" to changed) + good.drop(1), "checksum")
    refused("a file missing", good.drop(1), "missing a.onnx")
    refused("no licence", good.filter { it.first != "LICENSE" }, "missing LICENSE")
    refused("a path climbing out", good + ("../evil" to "x".toByteArray()), "unexpected")
    refused("a file too big", listOf("a.onnx" to ByteArray(200_001)) + good.drop(1), "larger")
    check("nothing was written outside", !File(root, "evil").exists() && !File(root, "voices/evil").exists())
    root.deleteRecursively()

    check("voice ids", NeuralIds.speaker("supertonic:0") == 0 && NeuralIds.speaker("supertonic:9") == 9)
    check("not voice ids", listOf("", "supertonic:", "supertonic:10", "supertonic:-1", "en-us-x-sfg").all { NeuralIds.speaker(it) == null })
    check("speed is kept in the model's range", NeuralIds.speed(0.5f) == 0.7f && NeuralIds.speed(2.5f) == 2.0f && NeuralIds.speed(1f) == 1.05f)
    check("seven pinned files", NeuralFiles.FILES.size == 7 && NeuralFiles.FILES.all { it.sha256.length == 64 && it.size > 0 })
}

fun main() {
    textTests()
    pipelineTests()
    fileTests()
    println("$passed passed, $failed failed")
    exitProcess(if (failed == 0) 0 else 1)
}
