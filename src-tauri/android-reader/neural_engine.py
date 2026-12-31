#!/usr/bin/env python3
# Brought to u by MidManStudio
"""
Puts the built-in voice's engine (sherpa-onnx) into the generated Android project. Called by install.py.

  * downloads sherpa-onnx's Android libraries (version and sha256 pinned) and takes the two 32-bit ones the phone needs;
  * copies sherpa/Tts.kt (sherpa-onnx's Kotlin API, Apache-2.0, unchanged) and neural/NeuralVoice.kt;
  * adds a keep rule, so a shrunk build cannot rename what the native code looks up by name.

If any of that fails (no network, a changed file), it takes back what it added and installs neural/NeuralVoiceStub.kt: the
app builds and works, without a built-in voice. MIDNOTE_NEURAL=off does that on purpose. MIDNOTE_SHERPA_ARCHIVE=<file> uses
a local copy of the download (still checked).

No espeak-ng (GPL) is in these libraries: sherpa-onnx dropped it in 2.0.0.
"""
import hashlib
import os
import re
import shutil
import tarfile
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
VERSION = "2.0.4"
URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/v%s/sherpa-onnx-v%s-android.tar.bz2" % (VERSION, VERSION)
SHA256 = "f173fd0253aba5a2258816a72dc2789e34f9a7ac27d29994e347adb9bdfe7305"
ABI = "armeabi-v7a"  # the Galaxy A13 runs a 32-bit Android; the workflow builds --target armv7
LIBS = ["libonnxruntime.so", "libsherpa-onnx-jni.so"]
RULES_NAME = "midnote-neural.pro"
RULES = "# native code finds these by name\n-keep class com.k2fsa.sherpa.onnx.** { *; }\n"


def fetch(url, dest, tries=3):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=120) as response, open(dest, "wb") as out:
                shutil.copyfileobj(response, out)
            return
        except OSError:
            if attempt == tries - 1:
                raise
            time.sleep(5 * (attempt + 1))


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def extract_libs(archive, into):
    """The wanted libraries, by exact member name (nothing else in the archive is written anywhere)."""
    wanted = {"jniLibs/%s/%s" % (ABI, name): name for name in LIBS}
    found = {}
    with tarfile.open(archive, "r:bz2") as tar:
        for member in tar:
            name = member.name[2:] if member.name.startswith("./") else member.name
            if name in wanted and member.isfile():
                path = os.path.join(into, wanted[name])
                with tar.extractfile(member) as src, open(path, "wb") as out:
                    shutil.copyfileobj(src, out)
                found[wanted[name]] = path
    missing = [name for name in LIBS if name not in found]
    if missing:
        raise ValueError("the sherpa-onnx download has no " + ", ".join(missing))
    return found


def kotlin(source, package):
    with open(source, encoding="utf-8") as f:
        text = f.read()
    out, n = re.subn(r"^package\s+[A-Za-z0-9_.]+\s*$", "package " + package, text, count=1, flags=re.MULTILINE)
    if n != 1:
        raise ValueError(os.path.basename(source) + " has no package line to rewrite")
    return out


def install(main_dir, package_dir, package, created, sha256=None):
    """Returns (engine_installed, why_not). Every file it newly writes is appended to `created`."""
    added = []

    def put(path, text=None, copy=None):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if not os.path.exists(path):
            added.append(path)
        if copy:
            shutil.copyfile(copy, path)
        else:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)

    voice = os.path.join(package_dir, "NeuralVoice.kt")
    why = None
    if os.environ.get("MIDNOTE_NEURAL") == "off":
        why = "switched off (MIDNOTE_NEURAL=off)"
    else:
        try:
            with tempfile.TemporaryDirectory() as tmp:
                archive = os.environ.get("MIDNOTE_SHERPA_ARCHIVE")
                if not archive:
                    archive = os.path.join(tmp, "sherpa.tar.bz2")
                    fetch(URL, archive)
                got = sha256_of(archive)
                if got != (sha256 or SHA256):
                    raise ValueError("the sherpa-onnx download has another checksum (%s)" % got[:16])
                for name, path in extract_libs(archive, tmp).items():
                    put(os.path.join(main_dir, "jniLibs", ABI, name), copy=path)
            put(os.path.join(main_dir, "java", "com", "k2fsa", "sherpa", "onnx", "Tts.kt"), copy=os.path.join(HERE, "sherpa", "Tts.kt"))
            put(os.path.join(main_dir, os.pardir, os.pardir, RULES_NAME), text=RULES)  # gen/android/app/
            put(voice, text=kotlin(os.path.join(HERE, "neural", "NeuralVoice.kt"), package))
        except Exception as e:  # the app must still build
            why = "%s: %s" % (type(e).__name__, e)
            for path in added:
                if os.path.exists(path):
                    os.remove(path)
            del added[:]
    if why:
        put(voice, text=kotlin(os.path.join(HERE, "neural", "NeuralVoiceStub.kt"), package))
    created.extend(added)
    return why is None, why
