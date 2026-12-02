// Round AP — the "Text size" stepper in the quick Settings panel: the note body's base size moves to the next smaller or larger
// size of the list the app already knows (stores/settings.svelte.ts FONT_SIZES). PURE.
/** The size one step smaller (dir -1) or larger (dir 1) than `current`. At either end it stays. A current value that isn't in the list
 *  counts as the nearest size in it. Empty list -> current. */
export function stepSize(sizes: readonly number[], current: number, dir: 1 | -1): number {
  if (sizes.length === 0) return current;
  let i = 0;
  let best = Infinity;
  for (let k = 0; k < sizes.length; k++) {
    const d = Math.abs(sizes[k] - current);
    if (d < best) {
      best = d;
      i = k;
    }
  }
  const next = Math.min(sizes.length - 1, Math.max(0, i + dir));
  return sizes[next];
}
