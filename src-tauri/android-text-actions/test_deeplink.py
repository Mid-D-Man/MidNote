#!/usr/bin/env python3
# Brought to u by MidManStudio
"""
Tests that the deep-link plugin cannot reach the text-selection entries, by REPLAYING what the plugin's build script does to the
manifest. The replay is a line-for-line port of two functions that run during `tauri android build`:
  - tauri-plugin-deep-link  build.rs   intent_filter()          (read at 2.6.3)
  - tauri-utils             build.rs   insert_into_xml()        (read at 2.11.0): inserts the block before EVERY line containing "</activity>"
and the config it reads is the real plugins.deep-link entry of src-tauri/tauri.conf.json, so a change there is followed.
If a future plugin version changes how it writes, these tests will not notice; check_deeplink.py on the built manifest in CI will.

Run:  python3 src-tauri/android-text-actions/test_deeplink.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import check_deeplink  # noqa: E402
import test_install  # noqa: E402

A = check_deeplink.A
BLOCK = "DEEP LINK PLUGIN"


def plugin_config():
    with open(os.path.join(HERE, "..", "tauri.conf.json"), encoding="utf-8") as f:
        return json.load(f)["plugins"]["deep-link"]["mobile"]


def intent_filter(domain):  # port of build.rs intent_filter()
    host = '<data android:host="%s" />' % domain["host"] if domain.get("host") else ""
    auto_verify = 'android:autoVerify="true" ' if domain.get("appLink") else ""
    schemes = "\n    ".join('<data android:scheme="%s" />' % s for s in domain.get("scheme", []))
    return (
        '<intent-filter %s>\n    <action android:name="android.intent.action.VIEW" />\n'
        '    <!-- ChromeOS ARC++ uses a different action for deep links -->\n'
        '    <action android:name="org.chromium.arc.intent.action.VIEW" />\n'
        '    <category android:name="android.intent.category.DEFAULT" />\n'
        '    <category android:name="android.intent.category.BROWSABLE" />\n    %s\n    %s\n</intent-filter>' % (auto_verify, schemes, host)
    ).strip()


def insert_into_xml(xml, block_identifier, parent_tag, contents):  # port of tauri-utils insert_into_xml()
    comment = "<!-- %s. AUTO-GENERATED. DO NOT REMOVE. -->" % block_identifier
    closing = "</%s>" % parent_tag
    out, found = [], False
    for line in xml.split("\n"):
        if comment in line:
            found = not found
            continue
        if found:
            continue
        i = line.find(closing)
        if i != -1:
            indent = " " * (i + 4)
            out.append(indent + comment)
            out.extend(indent + l for l in contents.split("\n"))
            out.append(indent + comment)
        out.append(line)
    return "\n".join(out)


def run_plugin(manifest_path):
    with open(manifest_path, encoding="utf-8") as f:
        xml = f.read()
    contents = "\n".join(intent_filter(d) for d in plugin_config())
    with open(manifest_path, "w", encoding="utf-8") as f:
        f.write(insert_into_xml(xml, BLOCK, "activity", contents))


# what install.py produced BEFORE this fix: two exported activities with the filter inside them (the shape that broke sign-in)
LEGACY = """<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="MidNote">
        <activity android:name=".MainActivity" android:exported="true" android:launchMode="singleTask">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
        <activity android:name=".ProcessTextReadActivity" android:label="MidNote: Read aloud" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.PROCESS_TEXT" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>
        <activity android:name=".ProcessTextNoteActivity" android:label="MidNote: Make a note" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.PROCESS_TEXT" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>
    </application>
</manifest>
"""


class DeepLinkTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def manifest(self, text):
        p = os.path.join(self.tmp, "AndroidManifest.xml")
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
        return p

    def installed(self):
        gen = os.path.join(self.tmp, "gen")
        main, _ = test_install.make_project(gen)
        self.assertEqual(test_install.run_installer(gen).returncode, 0)
        return os.path.join(main, "AndroidManifest.xml")

    # ---- the bug, reproduced
    def test_the_old_shape_gets_the_sign_in_filters_on_all_three_components(self):
        p = self.manifest(LEGACY)
        run_plugin(p)
        lines, problems = check_deeplink.check(p)
        who = check_deeplink.who_answers(check_deeplink.components(p), action=check_deeplink.VIEW, categories=check_deeplink.BROWSER_LINK, scheme="midnote", host="auth")
        self.assertEqual(who, ["MainActivity", "ProcessTextNoteActivity", "ProcessTextReadActivity"])  # = the chooser seen on the phone
        self.assertTrue(problems)

    def test_the_old_shape_is_caught_by_the_check(self):
        p = self.manifest(LEGACY)
        run_plugin(p)
        r = subprocess.run([sys.executable, os.path.join(HERE, "check_deeplink.py"), p], capture_output=True, text=True)
        self.assertEqual(r.returncode, 1)
        self.assertIn("DEEP-LINK CHECK FAILED", r.stderr)

    # ---- the fix
    def test_the_installed_shape_keeps_the_sign_in_filters_on_main_activity_alone(self):
        p = self.installed()
        run_plugin(p)
        lines, problems = check_deeplink.check(p)
        self.assertEqual(problems, [])
        comps = check_deeplink.components(p)
        for host in ("auth", "new"):
            self.assertEqual(check_deeplink.who_answers(comps, action=check_deeplink.VIEW, categories=check_deeplink.BROWSER_LINK, scheme="midnote", host=host), ["MainActivity"])

    def test_the_text_selection_menu_still_finds_both_entries(self):
        p = self.installed()
        run_plugin(p)
        who = check_deeplink.who_answers(check_deeplink.components(p), action=check_deeplink.PROCESS_TEXT, categories=["android.intent.category.DEFAULT"], mime="text/plain")
        self.assertEqual(who, ["ProcessTextNoteAlias", "ProcessTextReadAlias"])

    def test_the_plugin_finds_exactly_one_closing_activity_line(self):
        p = self.installed()
        with open(p, encoding="utf-8") as f:
            self.assertEqual(sum(1 for line in f if "</activity>" in line), 1)  # MainActivity's

    def test_the_check_passes_on_the_built_shape_from_the_command_line(self):
        p = self.installed()
        run_plugin(p)
        r = subprocess.run([sys.executable, os.path.join(HERE, "check_deeplink.py"), p], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("OK: the midnote:// links go to MainActivity and nothing else.", r.stdout)

    def test_the_plugin_runs_again_on_a_later_build_with_the_same_result(self):
        p = self.installed()
        run_plugin(p)
        with open(p, encoding="utf-8") as f:
            once = f.read()
        run_plugin(p)
        with open(p, encoding="utf-8") as f:
            self.assertEqual(f.read(), once)
        ET.parse(p)  # still well-formed

    def test_installing_after_the_plugin_has_run_still_ends_up_right(self):
        p = self.manifest(LEGACY)
        run_plugin(p)  # a manifest that already carries the old, wrong blocks
        gen = os.path.join(self.tmp, "gen2")
        main, _ = test_install.make_project(gen)
        shutil.copy(p, os.path.join(main, "AndroidManifest.xml"))
        self.assertEqual(test_install.run_installer(gen).returncode, 0)
        run_plugin(os.path.join(main, "AndroidManifest.xml"))
        # the legacy activities were replaced, so only MainActivity is left holding the sign-in filters
        _, problems = check_deeplink.check(os.path.join(main, "AndroidManifest.xml"))
        self.assertEqual(problems, [])

    # ---- the check itself
    def test_any_other_activity_with_children_is_caught(self):
        p = self.installed()
        with open(p, encoding="utf-8") as f:
            xml = f.read()
        extra = '    <activity android:name=".SomethingElse" android:exported="false">\n        <meta-data android:name="x" android:value="y" />\n    </activity>\n'
        xml = xml.replace("</application>", extra + "</application>")
        with open(p, "w", encoding="utf-8") as f:
            f.write(xml)
        run_plugin(p)
        _, problems = check_deeplink.check(p)
        self.assertTrue(any("SomethingElse" in x for x in problems), problems)

    def test_a_missing_manifest_fails(self):
        r = subprocess.run([sys.executable, os.path.join(HERE, "check_deeplink.py"), os.path.join(self.tmp, "nope.xml")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 1)

    # ---- the matcher, against cases whose answer is known
    def test_matching_rules(self):
        def f(xml):
            return check_deeplink.Filter(ET.fromstring('<intent-filter xmlns:android="http://schemas.android.com/apk/res/android">%s</intent-filter>' % xml))
        view = '<action android:name="android.intent.action.VIEW"/><category android:name="android.intent.category.DEFAULT"/><category android:name="android.intent.category.BROWSABLE"/>'
        link = f(view + '<data android:scheme="midnote"/><data android:host="auth"/>')
        m = check_deeplink.matches
        cats = check_deeplink.BROWSER_LINK
        self.assertTrue(m(link, check_deeplink.VIEW, cats, scheme="midnote", host="auth"))
        self.assertFalse(m(link, check_deeplink.VIEW, cats, scheme="midnote", host="other"))
        self.assertFalse(m(link, check_deeplink.VIEW, cats, scheme="https", host="auth"))
        self.assertFalse(m(link, "android.intent.action.SEND", cats, scheme="midnote", host="auth"))
        pt = f('<action android:name="android.intent.action.PROCESS_TEXT"/><category android:name="android.intent.category.DEFAULT"/><data android:mimeType="text/plain"/>')
        self.assertTrue(m(pt, check_deeplink.PROCESS_TEXT, ["android.intent.category.DEFAULT"], mime="text/plain"))
        self.assertFalse(m(pt, check_deeplink.VIEW, cats, scheme="midnote", host="auth"))  # a text-only filter never answers a midnote:// link
        self.assertFalse(m(pt, check_deeplink.PROCESS_TEXT, ["android.intent.category.DEFAULT"], mime="image/png"))


if __name__ == "__main__":
    unittest.main()
