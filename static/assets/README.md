# Built-in pictures

The pictures that come with MidNote. Everything here is PLACEHOLDER art (simple made-up shapes): replace it with your own drawings.

| Folder        | Used for                                             | Shown in                      | Size to draw      |
| ------------- | ---------------------------------------------------- | ----------------------------- | ----------------- |
| `themes/`      | header themes: the card, the editor top bar          | Header theme, "Built-in"       | wide, about 720 x 240 |
| `backgrounds/` | page backgrounds behind a note, todo or the list     | Body theme, "Built-in"         | tall, about 360 x 720 |
| `icons/`       | the small badge next to a title; board image nodes   | Icon, "Built-in"; board images | square, about 128 x 128, transparent |

## Replace a picture

Save your file in the same folder under the SAME NAME (for example `themes/dusk.svg`). If your file is a jpg, png or webp,
use its own name and change that one line in `src/lib/utils/builtinImages.ts` (the 4th value of the row, for example
`["dusk", "Dusk", "#ffffff", "dusk.jpg"]`).

## Add a picture

Put the file in the folder and add one row to the matching list in `src/lib/utils/builtinImages.ts`:
`[file name without .svg, label, text colour]`. The text colour is the colour that reads on your picture:
`"#ffffff"` on dark art, `"#000000"` on light art (icons ignore it).

Built-in pictures are never uploaded, synced or counted against any picture limit, and are not in a backup. A note only
remembers which built-in picture it uses (its id, like `builtin-theme-dusk`). Do not rename an id of a picture people may
already have chosen: change only its file.
