// The extra actions behind the toolbar's pinned button: move the caret, align lines, work on tables.
import { Extension } from "@tiptap/core";
import { Selection, TextSelection, type EditorState } from "@tiptap/pm/state";

export type Align = "left" | "center" | "right" | "justify";

/** Line alignment, saved as a style on the line's own <div>. Left is the default and writes nothing. */
export const TextAlign = Extension.create({
  name: "textAlign",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph"],
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (el: HTMLElement) => (["center", "right", "justify"].includes(el.style.textAlign) ? el.style.textAlign : null),
            renderHTML: (attrs: Record<string, unknown>) => (attrs.textAlign ? { style: `text-align: ${attrs.textAlign}` } : {}),
          },
        },
      },
    ];
  },
});

/** Where one tap of the left or right arrow puts the caret. A selection collapses to that end first, as arrow keys do. */
export function caretAfterArrow(state: EditorState, dir: -1 | 1): Selection {
  const { selection, doc } = state;
  if (!selection.empty) return TextSelection.near(dir < 0 ? selection.$from : selection.$to, dir);
  const pos = Math.max(0, Math.min(doc.content.size, selection.head + dir));
  return Selection.near(doc.resolve(pos), dir);
}
