#!/usr/bin/env python3
# Brought to u by MidManStudio
"""
Builds the voice pack MidNote downloads (the zip attached to the GitHub release). Run by .github/workflows/publish-voice-pack.yml.

  python3 build_voice_pack.py --archive sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2 --license LICENSE --out pack.zip

The files and their checksums are read from kotlin/NeuralFiles.kt, the same pins the app checks, so a pack the app would
refuse cannot be built. --license is Supertonic 3's OpenRAIL-M licence (NOT the MIT file inside the download, which covers
only code): whoever gets the model must be given it, with a note saying which files were changed.
"""
import argparse
import hashlib
import os
import re
import sys
import tarfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
NOTICE = """MidNote voice pack: Supertonic 3

Model: Supertonic 3, Copyright (c) Supertone Inc. https://huggingface.co/Supertone/supertonic-3
Licence: BigScience Open RAIL-M (the LICENSE file beside this note). Its use restrictions (Attachment A) apply to you.

THESE FILES WERE CHANGED from the model as Supertone publishes it: the ONNX files are int8 quantised, the voice styles are
merged into voice.bin and the character index is converted to unicode_indexer.bin. The conversion is sherpa-onnx's
(https://github.com/k2-fsa/sherpa-onnx, scripts/supertonic); MidNote repackaged the result as this zip without altering it.

The voices are computer generated.
"""


def pins():
    with open(os.path.join(HERE, "kotlin", "NeuralFiles.kt"), encoding="utf-8") as f:
        found = re.findall(r'Pin\("([^"]+)", (\d+)L, "([0-9a-f]{64})"\)', f.read())
    if len(found) != 7:
        raise SystemExit("expected 7 pinned files in NeuralFiles.kt, found %d" % len(found))
    return {name: (int(size), sha) for name, size, sha in found}


def build(archive, license_path, out):
    with open(license_path, "rb") as f:
        licence = f.read()
    for needed in (b"Open RAIL", b"Attachment A"):
        if needed not in licence:
            raise SystemExit("%s is not the OpenRAIL-M licence (no %r in it)" % (license_path, needed.decode()))
    wanted = pins()
    data = {}
    with tarfile.open(archive, "r:bz2") as tar:
        for member in tar:
            name = os.path.basename(member.name)
            if member.isfile() and name in wanted:
                data[name] = tar.extractfile(member).read()
    for name, (size, sha) in wanted.items():
        if name not in data:
            raise SystemExit("the download has no " + name)
        if len(data[name]) != size or hashlib.sha256(data[name]).hexdigest() != sha:
            raise SystemExit(name + " is not the file NeuralFiles.kt pins")
    data["LICENSE"] = licence
    data["NOTICE"] = NOTICE.encode("utf-8")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for name in list(wanted) + ["LICENSE", "NOTICE"]:
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, data[name])


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--archive", required=True)
    p.add_argument("--license", required=True)
    p.add_argument("--out", required=True)
    a = p.parse_args(argv)
    build(a.archive, a.license, a.out)
    print("%s: %.1f MB" % (a.out, os.path.getsize(a.out) / 1048576))


if __name__ == "__main__":
    sys.exit(main())
