// A note's tables, when its HTML is turned into text: a line per row, cells apart. (Cells hold <div> lines of their
// own, so flattening the HTML as it stands ran cells together or broke one row over several lines.)

/** The rows of one <table>, each cell as inline HTML. */
function rowsOf(table: string): string[][] {
  return [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((cell) =>
      cell[2].replace(/<\/(div|p)>\s*<(div|p)\b[^>]*>/g, " ").replace(/<\/?(div|p)\b[^>]*>|<br\s*\/?>/g, "")
    )
  );
}

function replaceTables(html: string, render: (rows: string[][]) => string[]): string {
  if (!html.includes("<table")) return html;
  return html.replace(/<table\b[\s\S]*?<\/table>/g, (table) => {
    const rows = rowsOf(table);
    return rows.length ? render(rows).join("") : "";
  });
}

/** Plain text and previews: "a | b", one <div> per row. `end` goes inside each row (a space, where rows would touch). */
export function tablesToLines(html: string, end = ""): string {
  return replaceTables(html, (rows) => rows.map((cells) => `<div>${cells.join(" | ")}${end}</div>`));
}

/** Markdown: a GitHub-style table, which the reading view draws as one. */
export function tablesToRows(html: string): string {
  return replaceTables(html, (rows) => {
    const line = (cells: string[]) => `<div>| ${cells.join(" | ")} |</div>`;
    const escaped = rows.map((cells) => cells.map((c) => c.replace(/\|/g, "\\|")));
    return [line(escaped[0]), line(escaped[0].map(() => "---")), ...escaped.slice(1).map(line)];
  });
}
