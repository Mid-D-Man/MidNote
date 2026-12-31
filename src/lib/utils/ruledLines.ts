// The height of one row of a note as it is really drawn, for spacing the ruled lines.
// Not the line-height that was asked for: Android's WebView applies the phone's font-size setting to font-size and
// line-height but to no other length (a background's size included), so lines spaced by the asked-for figure miss the
// rows on any phone that is not on the default size. Smaller than default, and a one-row line got no rule at all.
const ROWS = 10; // measured over several rows so rounding in one does not add up down a long paragraph

export function measureRow(host: HTMLElement, asked: number): number {
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;white-space:pre;";
  probe.textContent = Array(ROWS).fill("x").join("\n");
  host.appendChild(probe);
  // the computed height, not the on-screen rectangle: it is in CSS px even inside something zoomed
  const row = parseFloat(getComputedStyle(probe).height) / ROWS;
  probe.remove();
  return row > 0 ? row : asked; // no layout to read (tests in jsdom)
}
