// Brought to u by MidManStudio
//
// Stands in for NeuralVoice.kt when the engine could not be put into a build (install.py says why in the build log): the
// app builds, reads with the phone's voices, and says it has no built-in voice.
package com.midmanstudio.midnote

import java.io.File

object NeuralVoice {
    val available: Boolean = false

    fun open(dir: File): NeuralSynth = throw UnsupportedOperationException("This build has no built-in voice (" + dir.name + ").")
}
