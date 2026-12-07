#!/usr/bin/env python3
# Brought to u by MidManStudio
"""
Proves, on the BUILT AndroidManifest.xml, that Android has exactly one way to open MidNote's deep links, so Google sign-in returns
straight to the app instead of showing an "Open with" chooser.

Why this exists. The deep-link plugin's build script writes the midnote:// intent-filters into the manifest by inserting them before
EVERY line that contains "</activity>" (tauri-utils insert_into_xml). Any other <activity> with children, such as the text-selection
entries ("MidNote: Read aloud", "MidNote: Make a note") used to be, therefore gets the sign-in filters as well, and Android then lists
all of them when the sign-in page hands control back. install.py now writes those two as childless <activity> + <activity-alias>.
This check keeps it that way: it runs after the build, asks "which components could answer this intent?" for the intents MidNote
actually receives, and fails the build when the answer is not exactly what it should be.

Run from the repository root (after the build):  python3 src-tauri/android-text-actions/check_deeplink.py [path/to/AndroidManifest.xml]
Exit 0 = fine, 1 = a problem (the message says which components answer what). Only the Python standard library is used.
"""
import os
import sys
import xml.etree.ElementTree as ET

ANDROID_NS = "http://schemas.android.com/apk/res/android"
A = "{%s}" % ANDROID_NS
DEFAULT_MANIFEST = os.path.join("src-tauri", "gen", "android", "app", "src", "main", "AndroidManifest.xml")


class Filter:
    def __init__(self, element):
        self.actions = {x.get(A + "name") for x in element.findall("action")}
        self.categories = {x.get(A + "name") for x in element.findall("category")}
        self.schemes, self.hosts, self.types, self.paths = set(), set(), set(), False
        for d in element.findall("data"):
            if d.get(A + "scheme"):
                self.schemes.add(d.get(A + "scheme"))
            if d.get(A + "host"):
                self.hosts.add(d.get(A + "host"))
            if d.get(A + "mimeType"):
                self.types.add(d.get(A + "mimeType"))
            if any(d.get(A + k) for k in ("path", "pathPrefix", "pathPattern", "pathSuffix", "pathAdvancedPattern")):
                self.paths = True  # a path rule narrows the filter; the probes below carry no path, so a path rule is treated as "may match"


def type_matches(filter_type, intent_type):
    if filter_type == "*/*" or filter_type == intent_type:
        return True
    ft, fs = filter_type.split("/", 1) if "/" in filter_type else (filter_type, "*")
    it, is_ = intent_type.split("/", 1) if "/" in intent_type else (intent_type, "*")
    return ft == it and (fs == "*" or is_ == "*" or fs == is_)


def matches(f, action, categories, scheme=None, host=None, mime=None):
    """Android's IntentFilter matching (action, category, then the data table from the 'Intent filters' documentation)."""
    if action not in f.actions:
        return False
    if not set(categories) <= f.categories:
        return False
    has_data_spec = bool(f.schemes or f.types)
    if scheme is None and mime is None:
        return not has_data_spec  # no URI and no type: only a filter that asks for neither
    if scheme is not None and mime is None:  # a URI without a type
        if f.types or scheme not in f.schemes:
            return False
        return not f.hosts or host in f.hosts or "*" in f.hosts
    if scheme is None and mime is not None:  # a type without a URI
        return not f.schemes and any(type_matches(t, mime) for t in f.types)
    # both a URI and a type
    if not any(type_matches(t, mime) for t in f.types):
        return False
    if not f.schemes:
        return scheme in ("content", "file")
    return scheme in f.schemes and (not f.hosts or host in f.hosts or "*" in f.hosts)


def components(manifest_path):
    """[(tag, name, [Filter, ...])] for every <activity> and <activity-alias> in <application>."""
    root = ET.parse(manifest_path).getroot()
    app = root.find("application")
    if app is None:
        raise SystemExit("AndroidManifest.xml has no <application>")
    out = []
    for e in app:
        if e.tag in ("activity", "activity-alias"):
            out.append((e.tag, e.get(A + "name") or "?", [Filter(x) for x in e.findall("intent-filter")]))
    return out


def short(name):
    return name.rsplit(".", 1)[-1]


def who_answers(comps, **intent):
    return sorted({short(name) for _, name, filters in comps if any(matches(f, **intent) for f in filters)})


# the intents MidNote really receives, and who may answer each
VIEW = "android.intent.action.VIEW"
PROCESS_TEXT = "android.intent.action.PROCESS_TEXT"
BROWSER_LINK = ["android.intent.category.DEFAULT", "android.intent.category.BROWSABLE"]  # what a browser / Custom Tab sends for a link
PROBES = [
    ("Google sign-in returns to the app (midnote://auth)", dict(action=VIEW, categories=BROWSER_LINK, scheme="midnote", host="auth"), "only"),
    ("a midnote://new link", dict(action=VIEW, categories=BROWSER_LINK, scheme="midnote", host="new"), "only"),
    ("a midnote link of any other kind (a typo, an old link)", dict(action=VIEW, categories=BROWSER_LINK, scheme="midnote", host="anything"), "main-or-none"),
    ("text selected in another app (the \u22ee menu)", dict(action=PROCESS_TEXT, categories=["android.intent.category.DEFAULT"], mime="text/plain"), "aliases"),
]


def check(manifest_path):
    comps = components(manifest_path)
    problems, lines = [], []
    for title, intent, rule in PROBES:
        got = who_answers(comps, **intent)
        lines.append("  %-58s -> %s" % (title, ", ".join(got) if got else "(nothing)"))
        if rule == "only" and got != ["MainActivity"]:
            problems.append("%s must be answered by MainActivity alone, but %s answer%s it" % (title, ", ".join(got) if got else "nothing", "s" if len(got) == 1 else ""))
        elif rule == "main-or-none" and got not in ([], ["MainActivity"]):
            problems.append("%s must not reach anything but MainActivity, but %s answer it" % (title, ", ".join(got)))
        elif rule == "aliases" and any(not g.startswith("ProcessText") for g in got):
            problems.append("%s must only reach the text-selection entries, but %s answer it" % (title, ", ".join(got)))
    return lines, problems


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_MANIFEST
    if not os.path.exists(path):
        print("DEEP-LINK CHECK FAILED: %s does not exist" % path, file=sys.stderr)
        return 1
    lines, problems = check(path)
    print("Who answers what in %s:" % path)
    print("\n".join(lines))
    if problems:
        print("\nDEEP-LINK CHECK FAILED:", file=sys.stderr)
        for p in problems:
            print("  - " + p, file=sys.stderr)
        print("\nThe deep-link plugin writes its intent-filters before every '</activity>' line of the manifest. Any <activity> that has\n"
              "children gets them. Give such components no children (a childless <activity> plus an <activity-alias> for the filter).", file=sys.stderr)
        return 1
    print("\nOK: the midnote:// links go to MainActivity and nothing else.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
