// Brought to u by MidManStudio
//
// Plays the built-in voice's sound through an AudioTrack. A tail of silence follows each sentence and "done" means the
// playback head has passed the last real sample: AudioTrack.stop() moves the head back to zero, and a very short clip may
// not start at all without something behind it.
package com.midmanstudio.midnote

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.PlaybackParams
import android.util.Log

class AudioTrackPlayer : NeuralPlayer {
    @Volatile
    private var track: AudioTrack? = null

    override fun play(audio: NeuralAudio, pitch: Float, cancelled: () -> Boolean): Boolean {
        val total = audio.samples.size
        if (total == 0) return !cancelled()
        val rate = audio.sampleRate
        val least = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
        val bufferBytes = Math.max(least, rate / 5 * 4) // about 200 ms of float samples
        val t = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
            )
            .setAudioFormat(
                AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
            )
            .setBufferSizeInBytes(bufferBytes)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        track = t
        try {
            if (pitch != 1f) {
                try {
                    t.playbackParams = PlaybackParams().allowDefaults().setPitch(pitch)
                } catch (e: Exception) {
                    Log.w(TAG, "pitch not set", e)
                }
            }
            t.play()
            if (!write(t, audio.samples, cancelled)) return false
            if (!write(t, FloatArray(bufferBytes / 4), cancelled)) return false // the tail of silence
            val limit = System.currentTimeMillis() + 3000L + (bufferBytes / 4) * 1000L / rate
            while (t.playbackHeadPosition < total && System.currentTimeMillis() < limit) {
                if (cancelled()) return false
                Thread.sleep(20)
            }
            return !cancelled()
        } finally {
            track = null
            try {
                t.release()
            } catch (e: Exception) {
                Log.w(TAG, "release", e)
            }
        }
    }

    private fun write(t: AudioTrack, samples: FloatArray, cancelled: () -> Boolean): Boolean {
        var at = 0
        var stalled = 0
        while (at < samples.size) {
            if (cancelled()) return false
            val wrote = t.write(samples, at, Math.min(samples.size - at, 4096), AudioTrack.WRITE_BLOCKING)
            check(wrote >= 0) { "AudioTrack.write returned $wrote" }
            at += wrote
            if (wrote == 0) {
                check(++stalled < 300) { "the audio output is not taking sound" }
                Thread.sleep(10)
            } else stalled = 0
        }
        return true
    }

    /** Called from another thread: makes a blocked write return, and the loop then sees that it was cancelled. */
    override fun stop() {
        try {
            track?.pause()
            track?.flush()
        } catch (e: Exception) {
            Log.w(TAG, "stop", e)
        }
    }

    private companion object {
        const val TAG = "MidNoteVoice"
    }
}
