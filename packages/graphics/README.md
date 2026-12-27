# Graphics

Animated graphics drawn with Canvas 2D. A model picks a template and writes the words. The template
and the theme decide layout, type, colour, artwork, and motion.

- `src/index.ts`: the functions other packages use.
- `src/theme.ts`: the looks. A theme is data, so a creator's own style can be one.
- `src/stage.ts`: one frame. Where text may go, what time it is, when each item arrives.
- `src/text.ts`: fits, wraps, and animates text. `src/shapes.ts`: lines and panels.
- `src/art.ts`: the large artwork of each theme.
- `src/templates/`: one file per template.

`npm run sheets -- title --theme riso` draws contact sheets. Add `--film` for MP4s.
`npm run speed` times every template. After changing a theme's fonts, run `npx tsx scripts/measure-fonts.ts`.

Browser: `await loadGraphicFonts(theme)` from `@picassio/graphics/fonts` before the first frame.
Node: `registerGraphicFonts(GlobalFonts)` from `@picassio/graphics/fonts.node` once.

The bundled fonts are under the SIL Open Font License 1.1. Each font package holds its licence.
