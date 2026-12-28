# Graphics

Animated graphics drawn with Canvas 2D. A model picks a template and writes the words. The template
and the theme decide layout, type, colour, artwork, and motion.

- `src/index.ts`: the functions other packages use.
- `src/theme.ts`: the looks. A theme is data, so a creator's own style can be one.
- `src/stage.ts`: one frame. Where text may go, what time it is, when each item arrives.
- `src/text.ts`: fits, wraps, and animates text. `src/shapes.ts`: lines and panels.
- `src/art.ts`: the backgrounds. Each theme has five, and `look` chooses. `src/decor.ts` holds four of them.
- `src/icons.ts`: line icons that draw themselves. `scripts/make-icons.ts` chooses which.
- `src/photos.ts`: photos that move slowly, and printed photos.
- `src/templates/`: one file per template, with an `example` that is used in previews and tests.

`npm run sheets -- title --theme riso` draws contact sheets. Add `--film` for MP4s.
`npm run speed` times every template. After changing a theme's fonts, run `npx tsx scripts/measure-fonts.ts`.

Fonts, line breaking, and colour maths come from `@picassio/render`. A theme may use any name in `FONT_NAMES`.

The icons come from Lucide. Their licence is in `licenses/icons.txt`.
