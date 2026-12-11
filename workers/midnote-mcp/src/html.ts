// HTML <-> text for the connector. No DOM (a Worker has none), no dependencies.
//
//   htmlToText   what a note stores (<div> lines, <ul>/<ol>, checklists, <strong>/<em>/<s>) -> readable text for Claude
//   textToHtml   what Claude writes (light Markdown) -> the HTML a note stores. The SAME rules as the app's own aiTextToHtml
//                (src/lib/utils/aiNoteHtml.ts, used by "Create with AI"): scripts/test-mcp-worker.mjs checks the two give identical output.

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Invisible and odd space characters out, as the app's own plain-text export does. */
export function cleanText(s: string): string {
  return s.replace(/[\u200b-\u200d\u2060\ufeff]/g, "").replace(/[\u00a0\u2007\u202f]/g, " ");
}

const BLOCK = new Set(["div", "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "tr", "table", "hr"]);
const MARKS: Record<string, string> = { strong: "**", b: "**", em: "*", i: "*", s: "~~", strike: "~~", del: "~~", code: "`" };

export function htmlToText(html: string): string {
  const src = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "");
  let out = "";
  const lists: Array<{ ordered: boolean; n: number }> = [];
  const blockStarts: number[] = []; // where each open block began, to give an empty one its blank line
  let markerEnd = -1; // where the text right after a list marker begins: a block opening there ("- <div>x</div>") stays on the marker's line
  const atLineStart = () => out === "" || out.endsWith("\n");
  const newline = () => {
    if (!atLineStart()) out += "\n";
  };
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+|<)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[4] !== undefined) {
      out += decodeEntities(m[4].replace(/\s*\n\s*/g, " "));
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? "";
    if (tag === "br") {
      out += "\n";
    } else if (tag === "ul" || tag === "ol") {
      if (closing) {
        lists.pop();
        newline();
      } else {
        newline();
        lists.push({ ordered: tag === "ol", n: Number(/\bstart="?(\d+)/i.exec(attrs)?.[1] ?? 1) });
      }
    } else if (tag === "li") {
      if (closing) {
        newline();
      } else {
        newline();
        const top = lists[lists.length - 1];
        const task = /data-type="taskItem"/i.test(attrs);
        const indent = "  ".repeat(Math.max(0, lists.length - 1));
        if (task) out += `${indent}${/data-checked="true"/i.test(attrs) ? "[x]" : "[ ]"} `;
        else if (top?.ordered) out += `${indent}${top.n++}. `;
        else out += `${indent}- `;
        markerEnd = out.length;
      }
    } else if (BLOCK.has(tag)) {
      if (tag === "hr") {
        newline();
        out += "---\n";
      } else if (closing) {
        const start = blockStarts.pop();
        if (start !== undefined && out.length === start) out += "\n"; // an empty <div></div> is a blank line
        newline();
      } else {
        if (out.length !== markerEnd) newline();
        blockStarts.push(out.length);
        if (tag === "pre") out += "```\n";
      }
      if (tag === "pre" && closing) {
        newline();
        out += "```\n";
      }
    } else if (MARKS[tag]) {
      out += MARKS[tag];
    }
    // every other tag (span, a, label, input, u, ...) contributes only its text
  }
  return cleanText(out).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------------------------------------------------------------------------------------------------- text -> HTML (same rules as aiNoteHtml.ts)

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function inlineToHtml(escaped: string): string {
  return escaped
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<![\w_])__(?=\S)([^_\n]+?)(?<=\S)__(?![\w_])/g, "<strong>$1</strong>")
    .replace(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, "<s>$1</s>")
    .replace(/(?<![*\w])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![*\w])/g, "<em>$1</em>")
    .replace(/(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?![\w_])/g, "<em>$1</em>");
}

type Block = { kind: "p"; html: string } | { kind: "blank" } | { kind: "ul" | "ol"; items: string[]; start: number };

const BULLET = /^\s*[-*•+]\s+(.*)$/;
const ORDERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^\s*```/;

function itemText(raw: string): string {
  const t = raw.replace(/^\[( |x|X)\]\s+/, (_, c: string) => (c === " " ? "☐ " : "☑ "));
  return inlineToHtml(escapeHtml(t.trim()));
}

export function textToHtml(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  const nextKind = (from: number): "ul" | "ol" | null => {
    for (let j = from; j < lines.length; j++) {
      if (lines[j].trim() === "") continue;
      return BULLET.test(lines[j]) && !RULE.test(lines[j]) ? "ul" : ORDERED.test(lines[j]) ? "ol" : null;
    }
    return null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line) || RULE.test(line)) continue;
    if (line.trim() === "") {
      const open = blocks[blocks.length - 1];
      if (open && (open.kind === "ul" || open.kind === "ol") && nextKind(i + 1) === open.kind) continue;
      if (blocks.length > 0 && blocks[blocks.length - 1].kind !== "blank") blocks.push({ kind: "blank" });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ kind: "p", html: `<strong>${inlineToHtml(escapeHtml(h[1]))}</strong>` });
      continue;
    }
    const b = BULLET.exec(line);
    const o = b ? null : ORDERED.exec(line);
    if (b || o) {
      const kind = b ? "ul" : "ol";
      const item = itemText(b ? b[1] : o![2]);
      const last = blocks[blocks.length - 1];
      if (last && last.kind === kind) last.items.push(item);
      else blocks.push({ kind, items: [item], start: o ? Number(o[1]) : 1 });
      continue;
    }
    blocks.push({ kind: "p", html: inlineToHtml(escapeHtml(line.trim())) });
  }
  while (blocks.length > 0 && blocks[blocks.length - 1].kind === "blank") blocks.pop();
  return blocks
    .map((b) => {
      if (b.kind === "blank") return "<div></div>";
      if (b.kind === "p") return `<div>${b.html}</div>`;
      const li = b.items.map((x) => `<li><div>${x}</div></li>`).join("");
      return b.kind === "ol" ? `<ol${b.start !== 1 ? ` start="${b.start}"` : ""}>${li}</ol>` : `<ul>${li}</ul>`;
    })
    .join("");
}
