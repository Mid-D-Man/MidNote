#!/usr/bin/env node
// The note editor's rules that jsdom can check: how far to scroll for the caret, the glide, what the arrows do, how
// alignment and tables are saved, and that a table's cells stay apart when a note becomes text or a file.
// (Where things land on a phone screen needs a real browser; this is the logic.)
//   node scripts/test-editor.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
for (const k of ["window", "document", "DOMParser", "Node", "HTMLElement", "Element", "MutationObserver", "getSelection", "navigator"]) {
  Object.defineProperty(globalThis, k, { configurable: true, value: k === "window" ? dom.window : typeof dom.window[k] === "function" && k === "getSelection" ? dom.window.getSelection.bind(dom.window) : dom.window[k] });
}

const bundled = await build({
  stdin: {
    contents: `
      export * from "$lib/utils/caretFollow"; export * from "$lib/utils/noteCommands"; export * from "$lib/utils/tableText"; export * from "$lib/utils/ruledLines";
      export { noteHtmlToMarkdown } from "$lib/utils/noteMarkdown"; export { htmlToBlocks } from "$lib/utils/export/blocks";
      export { stripHtml, htmlToPlainText } from "$lib/utils/richText"; export { parseMarkdown } from "$lib/utils/markdown";
      export { Editor } from "@tiptap/core"; export { default as StarterKit } from "@tiptap/starter-kit"; export { TableKit } from "@tiptap/extension-table";
      export { TextSelection } from "@tiptap/pm/state";`,
    resolveDir: root,
    sourcefile: "entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  alias: { $lib: path.join(root, "src/lib") },
  define: { "import.meta.env": "{}" },
  logLevel: "silent",
});
// blocks.ts reaches a couple of Svelte stores; their runes only need to hand values back here
const same = (v) => v;
same.raw = same.snapshot = same;
globalThis.$state = same;
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: () => () => {} });
const m = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

let bad = 0;
function check(ok, text) {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${text}`);
}

// ---- how far to scroll
check(m.caretScrollDelta(100, 120, 50, 400, 20) === 0, "a caret well inside stays put");
check(m.caretScrollDelta(390, 410, 50, 400, 20) === 30, "one under the bar is brought a line above it");
check(m.caretScrollDelta(40, 60, 50, 400, 20) === -30, "one above the top comes down");
check(m.caretScrollDelta(95, 115, 80, 120, 20) === 0, "a sliver of room: no margin, no jumping");

// ---- the ruled lines' spacing is what a row really measures, not what was asked for
const host = document.body.appendChild(document.createElement("div"));
const real = globalThis.getComputedStyle;
globalThis.getComputedStyle = () => ({ height: "221px" }); // ten rows with the phone's text size at 85%
check(m.measureRow(host, 26) === 22.1, "a smaller system font gives the smaller row");
globalThis.getComputedStyle = () => ({ height: "" });
check(m.measureRow(host, 26) === 26, "with nothing to measure, the asked-for row stands");
globalThis.getComputedStyle = real;
check(host.childNodes.length === 0, "the probe row is taken out again");
host.remove();

// ---- the glide
let frames = [];
globalThis.requestAnimationFrame = (f) => frames.push(f);
const box = { scrollTop: 0, scrollHeight: 1000, clientHeight: 300, addEventListener() {} };
const run = (n) => {
  for (let i = 0; i < n && frames.length; i++) frames.shift()();
};
m.glideTo(box, 200);
run(3);
const mid = box.scrollTop;
check(mid > 0 && mid < 200, "it moves a part of the way each frame");
m.glideTo(box, 260);
check(frames.length === 1, "a new target does not start a second animation (restarting is what froze the browser's own)");
run(200);
check(box.scrollTop === 260 && frames.length === 0, "it ends exactly on the newest target");
m.glideTo(box, 5000);
run(200);
check(box.scrollTop === 700 && frames.length === 0, "it stops at the end of the note");

// ---- arrows, alignment, tables in a real editor
const Para = m.TextAlign;
const make = (content) => new m.Editor({ element: document.body.appendChild(document.createElement("div")), extensions: [m.StarterKit.configure({ link: false }), m.TableKit, Para], content });
const ed = make("<p>ab</p><p>cd</p>");
const at = (pos) => ed.view.dispatch(ed.state.tr.setSelection(m.TextSelection.create(ed.state.doc, pos)));
const arrow = (dir) => ed.view.dispatch(ed.state.tr.setSelection(m.caretAfterArrow(ed.state, dir)));
at(3);
arrow(1);
check(ed.state.selection.head === 5, "right arrow at a line's end goes to the next line's start");
arrow(-1);
check(ed.state.selection.head === 3, "and left goes back");
at(1);
arrow(-1);
check(ed.state.selection.head === 1, "left at the very start stays");
ed.view.dispatch(ed.state.tr.setSelection(m.TextSelection.create(ed.state.doc, 1, 3)));
arrow(1);
check(ed.state.selection.empty && ed.state.selection.head === 3, "an arrow collapses a selection to that end");
ed.commands.updateAttributes("paragraph", { textAlign: "center" });
check(ed.getHTML().includes('style="text-align: center'), "centring is saved on the line");
check(make(ed.getHTML()).getHTML() === ed.getHTML(), "and survives being opened again");

const t = make("<p>before</p>");
t.commands.focus("end");
t.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: false });
t.commands.insertContent("Rice");
t.commands.goToNextCell();
t.commands.insertContent("2 | bags");
const html = t.getHTML();
check(html.includes("<table") && make(html).getHTML() === html, "a table is saved and read back unchanged");

// ---- a table as text
const md = m.noteHtmlToMarkdown(html, { markdown: true });
check(/\| Rice \| 2 \\\| bags \|\n\| --- \| --- \|\n\|\s+\|\s+\|/.test(md), "Markdown gets a real table, with | inside a cell escaped");
check(m.parseMarkdown(md).some((b) => b.t === "table"), "which the reading view draws as a table");
const flat = m.stripHtml(html);
check(flat.includes("Rice | 2 | bags") && !flat.includes("Rice2"), "a card preview keeps cells apart");
check(m.htmlToPlainText(html).includes("Rice | 2 | bags\n"), "copied text keeps cells apart, a row per line");
const rows = m.htmlToBlocks(html).map((b) => (b.runs ?? []).map((r) => r.text).join(""));
check(rows.includes("Rice  |  2 | bags"), "PDF / Word export gets one line per row");
check(m.tablesToRows("<div>plain</div>") === "<div>plain</div>" && m.tablesToLines("<div>a</div>") === "<div>a</div>", "notes without a table are untouched");

if (bad) {
  console.error(`\n${bad} check(s) failed.`);
  process.exit(1);
}
console.log("\nEditor rules passed.");
