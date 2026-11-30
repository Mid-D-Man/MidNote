// Adding pages to a note (Actions -> Pages -> Add Page): the sheet asks what to call the new page and how many to make. A page whose
// name is left null is called "Page N" by its position (and follows if pages before it are deleted); a name that was typed is kept.

/** Most pages one "Add" makes. */
export const MAX_NEW_PAGES = 20;
/** Longest page name. */
export const MAX_PAGE_NAME = 60;

/** The name offered for the next page: "Page 4" when the note has 3. */
export function defaultPageName(totalPages: number): string {
  return `Page ${Math.max(1, Math.floor(totalPages) || 1) + 1}`;
}

/** A number of pages to make, as a whole number from 1 to MAX_NEW_PAGES (anything else becomes 1). */
export function clampCount(n: unknown): number {
  const v = typeof n === "number" ? n : typeof n === "string" && n.trim() !== "" ? Number(n) : NaN;
  if (!Number.isFinite(v)) return 1;
  return Math.min(MAX_NEW_PAGES, Math.max(1, Math.floor(v)));
}

function tidy(name: string): string {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_PAGE_NAME);
}

/** Is this the name that would be given anyway (or no name)? Then the page is simply numbered by its place. */
function isDefaultName(base: string, totalPages: number): boolean {
  return base === "" || base === defaultPageName(totalPages);
}

/**
 * The names (null = numbered by place) of the pages an "Add" makes, in order. One page gets the name as typed. Several get the typed
 * name with 1, 2, 3 ... after it ("Chapter 1", "Chapter 2"), unless the name is the offered one, when they are just the next numbers.
 */
export function newPageNames(o: { name: string; count: number; totalPages: number }): (string | null)[] {
  const base = tidy(o.name);
  const count = clampCount(o.count);
  if (isDefaultName(base, o.totalPages)) return Array.from({ length: count }, () => null);
  if (count === 1) return [base];
  return Array.from({ length: count }, (_, k) => `${base} ${k + 1}`.slice(0, MAX_PAGE_NAME));
}

/** What the pages will be called, for showing before they are made ("Page 4, Page 5"). */
export function previewPageNames(o: { name: string; count: number; totalPages: number }): string[] {
  return newPageNames(o).map((n, k) => n ?? `Page ${o.totalPages + 1 + k}`);
}
