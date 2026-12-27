# Motion graphics without a paid video API: schema, templates, themes, lint, narration sync

Research and design, 2026-12-27. Scope: LLM-authored graphics drawn with Canvas 2D (browser preview, `@napi-rs/canvas` on the server).

Labels: **[S]** from a cited source, **[T]** tested for this document (§8), **[D]** our design decision, **[U]** unverified, tune with real renders. Pixel values assume a 1080 px short side; `u` = short side / 1080.

## 1. Decisions in one page

1. **The model fills templates; it rarely draws.** The planner picks one of 20 templates from a one-line catalogue, then receives only that template's content schema (about 560 characters of JSON Schema on average [T]). The free `layers` schema is the fallback for custom pictures.
2. **Layers sit on a 6×6 grid inside the safe area, in half-cell steps.** Never pixels. In Code2Video's ablation, element-layout score was 45.2 with no anchors, 82.8 with a 6×6 grid and 77.2 with 8×8 [S1].
3. **Time is attached to words, not seconds.** An item has `cue: "exact words from the narration"`. The compiler finds the words and sets the time. Seconds are only a fallback.
4. **The model does not choose motion, colour or variant by default.** The theme supplies motion; a seeded picker supplies variant, mirror and ground. This is what keeps a cheap model's 20-minute video varied.
5. **`compile(clip, words, theme, aspect, seed) → layers` is pure**, and `draw(ctx, layers, t)` is a pure function of `t`. Preview, export and lint share both. Store the clip, not the compiled layers, unless the user detaches it for hand editing.
6. **Text must use `ctx.textRendering = 'geometricPrecision'`.** With the default, Chrome and `@napi-rs/canvas` widths differed by up to 0.77%, enough to wrap a line differently. With it, 65 of 70 Latin measurements matched to 0.05% and the worst was 0.86% [T].
7. **No live `filter: blur()`.** Three blurred text lines cost 54.5 ms per 1080p frame against 0.8 ms unblurred [T]. No preset uses blur.
8. **Lint runs on compiled geometry, not on a vision model.** Two repair rounds at most, then a deterministic fallback.

## 2. What the existing tools teach

| Tool | How it structures work | What we take | What we leave |
|---|---|---|---|
| HyperFrames (HeyGen, Apache-2.0) | HTML compositions, seekable timelines, a storyboard file, and `lint` + `check` for overflow, overlap, contrast, dead stretches and unread lines [S2, S3] | Lint as a gate, measured motion numbers, a "defaults that look generated" list | Free HTML/GSAP authoring: needs a strong model and a browser to render |
| Remotion skills | React components, `interpolate` with clamping, fit-text and overflow helpers, one component per scene [S4, S5] | Fit text by measuring, clamp all animation, minimum type sizes | Code as the document: hard to validate or hand-edit |
| Motion Canvas | Generators; named time events that move when the voice-over changes [S6] | Named, movable events. We go further: the name is the spoken phrase | Manual event placement |
| Lottie | JSON layers with in/out points, parenting, shape layers [S7]; slots for theming [S8] | Layer list with in/out times, colour tokens | Verbose keyframes, integer enums and index references: poor model targets [D] |
| Rive | View models bound to scene properties, so data changes without touching the design [S8, S9] | Strict split between content and design | State machines: a linear video does not need them |
| After Effects text animators | A range selector works on characters, words or lines [S10] | `by: line/word/char` plus `stagger` covers most text presets | Arbitrary expressions |
| Manim agents | Planner → coder → critic. TheoremExplainAgent reports misaligned text, overlapping shapes and inconsistent sizes as its common faults [S11] | Grid anchors; plan before drawing | Generated Python; visual critic as the only guard |
| Pictory, Fliki, InVideo | Split the script into scenes, match media per sentence, add voice and captions, then allow scene edits [S12, secondary sources] | Scene list as the editable unit | Keyword-matched stock on every sentence |

**Visual language worth copying** (principles, not assets):

- *Explainers*: start from a concrete situation; one diagram that grows, each part appearing when named; labels on the part, not in a legend [S3]. Signalling (pointing at what matters) helped learning with d = .38 in one meta-analysis; segmenting showed small to medium effects [S13].
- *Documentary*: paper, grids, slight handmade roughness. Vox-style graphics often run at 12 fps inside a 24 fps edit [S14]. A source line under every number.
- *Reels*: the hook is on screen at frame 0; a new beat every 2–4 s; one subject, stacked vertically; recompose, do not squeeze [S3].
- *Motion*: arrive on a long ease-out; exits 40–50% shorter than entrances; the next element starts when the previous is 30–50% done; a landed title is still [S3].
- *Signs of generated work*: every element fading and sliding up, floating or pulsing loops, three cards in a row, icons in circles, KPI grids, the narrator reading the screen [S3].

## 3. Layer schema

The complete zod source is in Appendix A. It was run with zod 4.6.7: valid samples parse, over-length text and unknown fields are rejected with a usable path [T].

### 3.1 Units and frames

| Thing | Unit |
|---|---|
| Position, size | Grid cells: x and y from 0 to 6 inside the content box, half steps. `bleed: true` maps the grid to the full frame |
| Time | Seconds from clip start (`at`, `until`); keyframe `t` is seconds from the layer's own start |
| `strokeW`, `radius` | `u` pixels |
| `rotate` | Degrees clockwise, about the box centre |
| Image focus, callout points | 0–1 of the image |
| Path data | Drawn in a 100×100 view box, contained in `box` |
| Colour | Token: `bg surface ink muted accent accent2 onAccent`. Hex is accepted for hand edits; lint counts it |

Content boxes (x range, y range):

| Aspect | Captions off | Captions on | Basis |
|---|---|---|---|
| 16:9, 1920×1080 | 96–1824, 72–1008 | 96–1824, 72–852 | Inside EBU's 5% graphics-safe margin [S15] |
| 9:16, 1080×1920 | 120–960, 288–1248 | 120–960, 288–1080 | HyperFrames' common zone for TikTok, Reels and Shorts is y 288–1248, x 120–888 [S3]. Meta ad guidance is reported as 14% top, 35% bottom, 6% sides [S16, secondary] |
| 1:1, 1080×1080 | 72–1008, 72–1008 | 72–1008, 72–876 | [D] |

The 9:16 box is centred at 540, so it is 72 px wider on the right than the common zone. **Rail rule:** text below y = 840 is clamped to x ≤ 888. If TikTok is the target, text is clamped to x ≤ 888 everywhere and x ≤ 780 below y = 840 [S3]. Ground, texture and images may fill the whole frame.

Seconds are the authoring unit only. `architecture.md` proposes integer ticks (240,000 per second) for the timeline, so the compiler rounds every resolved time to a tick once, and `draw` receives ticks converted to seconds.

### 3.2 Common layer fields

| Field | Default | Meaning |
|---|---|---|
| `id` | required | `a-z0-9-`, up to 24 characters, unique in the clip |
| `box` | required (not on `line`) | `{x,y,w,h}` in grid cells |
| `cue` / `at` | 0 | Start. `at` wins if both are set |
| `until` | clip end | End |
| `enter` / `exit` | theme default / none | `{preset, dur, ease, by, stagger}`; give only what differs |
| `keys` | none | 2–6 keyframes: `t` plus any of `x, y` (cell offsets), `scale`, `rotate`, `opacity`, `ease` |
| `opacity`, `rotate`, `bleed` | 1, 0, false | |

Array order is paint order. Type-specific fields:

| Type | Fields |
|---|---|
| `rect`, `ellipse` | `fill`, `stroke`, `strokeW`; `radius` on rect |
| `path` | `d` (≤ 800 characters), `fill`, `stroke`, `strokeW` |
| `line` | `from`, `to`: a **layer id** or a grid point. `bow` −1…1, `arrow`, `dashed`. With ids, the ends attach to box edges, so the model does no geometry |
| `text` | `text` (≤ 400), `role`, `color`, `align`, `valign`, `maxLines`. `*phrase*` marks emphasis (at most one, two in a quote; `\*` is a literal star). The theme decides how emphasis looks |
| `image` | `asset`, `fit`, `focus`, `pan` (4–8% travel over the clip), `treat`, `radius` |
| `icon` | `name` from the bundled set, `color`. Lucide is ISC with some Feather-derived MIT icons [S17]. An unknown name returns the three nearest names |
| `chart` | `kind` bar, hbar, line, donut, dots; `data` 2–24 `{label, value, cue}`; `prefix`, `suffix`, `decimals`, `highlight` |
| `counter` | `from`, `to`, `decimals`, `prefix`, `suffix`, `role`. Tabular digits; box reserved at the widest value |
| `group` | `layers` (own 6×6 grid), `clip`, `stagger`. **One level only**, so the schema has no recursion |

**Limits:** 24 top-level layers, 12 per group, 40 in total; 6 keys per layer; 1 chart per clip; 3 images; clip 0.8–30 s. Totals across groups are lint checks because zod sees each array alone.

### 3.3 Type roles

Size is the largest that fits, between max and floor. All in `u`.

| Role | Max | Floor | Line height | Max lines 16:9 / 9:16 / 1:1 |
|---|---|---|---|---|
| hero | 200 | 84 | 0.95 | 2 / 3 / 3 |
| title | 104 | 60 | 1.05 | 2 / 4 / 3 |
| heading | 64 | 44 | 1.1 | 2 / 2 / 2 |
| quote | 88 | 52 | 1.15 | 4 / 8 / 7 |
| body | 48 | 36 | 1.3 | 3 / 4 / 4 |
| label | 34 | 28 | 1.2 | 1 (2 in nodes and steps) |
| caption | 30 | 28 | 1.25 | 2 |
| code | 40 | 28 | 1.45 | 12 / 12 / 12 |

The 28 `u` floor matches HyperFrames' check for text under 2.6% of the short side [S3]. Remotion suggests 84 px headlines and 44 px supporting text at 1080 wide [S5]. Title, quote, body and label limits were fitted with long-word English in all six theme fonts at these box sizes and passed [T]. German and other long-word languages will need shorter limits [U].

### 3.4 Easing (7)

| Name | Curve | Use |
|---|---|---|
| `out` | cubic-bezier(.16, 1, .3, 1) | Default entrance. 80% of the travel is done at 23% of the time |
| `soft` | cubic-bezier(.33, 1, .68, 1) | Quiet entrances, fades |
| `inOut` | cubic-bezier(.65, 0, .35, 1) | Moves between two on-screen places |
| `in` | cubic-bezier(.5, 0, .75, 0) | Exits |
| `linear` | p | Pan, progress, typing |
| `back` | 1 + 2.4(p−1)³ + 1.4(p−1)² | Small overshoot; position and scale only |
| `spring` | 1 − e^(−7p)(cos 6.17p + 1.134 sin 6.17p) | Damping about 0.75; position and scale only |

Opacity and colour with `back` or `spring` are silently eased with `out`. Every curve is closed-form, so any frame renders alone.

### 3.5 Animation presets (12)

One list for both `enter` and `exit`. An exit plays the preset backwards, at half the duration, with `in`.

| Preset | Exact effect | Default s |
|---|---|---|
| `none` | Cut | 0 |
| `fade` | Opacity 0→1 | 0.30 |
| `slide-up/down/left/right` | 64 `u` travel; opacity done in the first 40% | 0.45 |
| `scale` | 0.86→1; opacity done in the first 40% | 0.40 |
| `wipe` | Clip edge crosses the box in reading direction | 0.45 |
| `mask-up` | Each line rises out of its own clipped baseline | 0.55 |
| `draw` | Stroke 0→100%; fill fades in over the last 30% | 0.80 |
| `type` | Graphemes appear at 28 per second, capped at 1.6 s | auto |
| `stamp` | Scale 1.18→1, no fade | 0.14 |

Stagger defaults: words 0.07 s, lines 0.12 s, characters 0.03 s, list items without cues 0.08 s. These sit in or near the ranges measured from HyperFrames' launch films [S3]. `by: char` is ignored for Arabic, Persian, Urdu and Indic scripts and becomes `word`; `letterSpacing` is forced to 0 for them.

`draw` uses `setLineDash([L·p, big])`, which works on a `Path2D` in the server library [T]. Canvas cannot report path length, so compute `L` once at compile time by flattening the path. `Path2D.trim()` exists in `@napi-rs/canvas` typings [T] but is not standard; do not use it.

## 4. Templates

### 4.1 Shared rules

- Clip shape: `{kind:"template", template, content, variant?, ground?, continues?}`. The model normally sends only the first three.
- Boxes below are `[x, y, w, h]` in grid cells. **W** = 16:9, **V** = 9:16, **S** = 1:1. One listed box applies to all three.
- `B1…Bn` are item start times from cues (§7). `e` is the theme's entrance duration (0.4 s × tempo).
- Ground and texture are present at 0.00. Something other than ground is visible by 0.10 s.
- **Attention rule** for all multi-item templates: at `Bk`, item k is `ink`; earlier items change to `muted` over 0.25 s. After the last item, all return to `ink`. This keeps long clips alive and points at what is being said.
- **`continues: true`** on the same template: items identical to the previous clip start already settled; only new ones animate. This is how one diagram grows over several sentences.
- Emphasis plays 0.20 s after its text lands, over 0.35 s, or on the spoken word if captions data has it.
- No exit by default. If the next clip has the same ground, content fades out in 0.20 s; if the ground changes, hard cut.
- Optional fields that are missing collapse; the remaining boxes keep their places.
- Every variant can be mirrored left–right in 16:9 and 1:1 (`photo`, `code`, `trend` excepted).

### 4.2 Catalogue

Field limits in characters. `?` = optional. Min = shortest useful clip.

**1. `title`** — opening. `kicker? 24, title 48, subtitle? 80, image?`. Min 2.5 s.
- W: kicker [0,1,4,.5], title [0,1.5,5,2], subtitle [0,4,4,1]. V: kicker [0,.5,6,.5], title [0,1,6,2.5], subtitle [0,4,5.5,1]. S: kicker [0,1,6,.5], title [0,1.5,6,2.5], subtitle [0,4.5,5,1].
- Motion: title 0.10 by line or word → kicker 0.35 → subtitle 0.70 → emphasis. In 9:16 as the first clip, the title is fully visible at frame 0 and only the emphasis animates.
- Variants: **a** left stack with theme ornament on the free side; **b** one hero word fills the width, rest small; **c** image bleed with the title on an ink plate (falls back to a without an image).

**2. `chapter`** — section break. `number 1–99, title 40`. Min 1.6 s.
- W: number [0,1,2,4], title [2.5,2,3.5,2]. V/S: number [0,.5,4,2.5], title [0,3.5,5.5,2].
- Motion: number `mask-up` 0.05 → rule draws 0.25 → title 0.35.
- Variants: **a** giant numeral; **b** numeral cropped off the frame edge, title over it in `ink` on a plate; **c** progress row of all chapters with the current one filled.

**3. `quote`** — quotation or key claim. `text 140, who? 32, role? 40, image?`. Min 0.5 s + 0.3 s per word.
- W: text [.5,1,5,3.5], who [.5,5,4,.5]. V: text [0,.5,6,4.5], who [0,5.2,5.5,.8]. S: text [0,.5,6,4.5], who [0,5.2,6,.8].
- Motion: words appear on their spoken times, else stagger 0.07 → who +0.3 after the last word. Captions are hidden for this clip.
- Variants: **a** full text, unspoken words `muted`, spoken words `ink`; **b** one phrase at a time, centred, `hero` size (for ≤ 60 characters or 9:16); **c** portrait or large mark on one third, text on two thirds.

**4. `bullets`** — 2–5 parallel points. `heading 40, items[{text 48, icon?, cue?}]`. Min 1.2 s per item.
- W: heading [0,.5,2,3], items [2.5,.5,3.5,5]. V: heading [0,0,6,1], items [0,1.25,6,4.75]. S: heading [0,0,6,1], items [0,1.5,6,4.5]. Items share the height equally.
- Motion: heading 0.10; item k at Bk; its rule or number draws first, text 0.08 later.
- Variants: **a** ruled rows with large numerals; **b** one item at a time at `title` size with a small index; **c** staircase, each row 0.5 cell further in (W), alternating sides (V/S).

**5. `number`** — one figure. `value, from?, prefix? 3, suffix? 6, decimals?, label 48, context? 80, source? 60, cue?`. Min 2.5 s.
- W: figure [0,1,6,2.5], label [0,3.75,4,.75], context [0,4.5,4,1], source [0,5.6,4,.4]. V/S: figure [0,1,6,2], label [0,3.2,5.5,1], context [0,4.3,5.5,1], source [0,5.6,5.5,.4].
- Motion: label 0.10; count runs 0.6–1.6 s and **lands on the last spoken word of the number**; underline or stamp on landing; context +0.4.
- Variants: **a** full-width figure; **b** figure beside a unit picture (100 dots, a filling column) when the suffix is `%`; **c** previous value struck through, new value stamped (needs `from`).

**6. `compare`** — two things on the same terms. `heading? 40, left/right {label 20, value? 10, points? 0–4 × 36, cue?}, winner?`. Min 3 s.
- W/S: heading [0,0,6,.75], left [0,1,3,5], right [3,1,3,5]. V: heading [0,0,6,.75], left [0,1,6,2.4], right [0,3.6,5.5,2.4].
- Motion: divider draws 0.10; left at B1, right at B2; points stagger 0.12; winner's ground floods with `accent` over 0.4 s at the end.
- Variants: **a** two full-bleed colour fields; **b** ledger table with shared rows; **c** balance: two blocks sized by `value` (needs both values numeric).

**7. `timeline`** — 3–6 dated events. `heading? 40, events[{when 10, text 40, cue?}]`. Min 1.2 s per event.
- W: heading [0,0,6,.75], axis at y 3, events alternate above and below in equal columns. V/S: axis at x 0.5, events stacked [1,1,4.5,5].
- Motion: axis draws to event k and arrives at Bk; dot stamps; date, then text +0.10.
- Variants: **a** full axis; **b** moving axis: the current event is centred and large, neighbours at the edges (6 events, W); **c** calendar slabs, one per event, that stack.

**8. `process`** — 3–6 ordered steps or a loop. `heading? 40, steps[{title 22, note? 44, icon?, cue?}], loop?`. Min 1.2 s per step.
- W: 3–4 steps in one row [0,1.5,6,3]; 5–6 in two rows of three, second row right-to-left. V/S: vertical chain [0,1,5.5,5]. `loop` uses a ring with labels outside.
- Motion: step k at Bk; the connector from k−1 draws over 0.3 s ending at Bk; the final arrow closes a loop last.
- Variants: **a** stations on a line; **b** one token (dot, document) travels through the steps; **c** interlocking blocks that build a wall.

**9. `bars`** — ranking or comparison, 2–8 values. `title 48, data[{label 18, value, cue?}], prefix?, suffix? 6, highlight?, note? 48, source? 60`. Min 3 s.
- W: title [0,0,6,1], plot [0,1.25,6,4], source [0,5.6,4,.4]. V: horizontal bars, title [0,0,6,1.25], plot [0,1.5,6,3.75]. S: as W, but horizontal bars above 5 items.
- Motion: title 0.10; baseline draws 0.25; bars grow from zero, highlight last or on its cue; values count with the bar; note +0.3 with a leader line.
- Baseline is always zero. Only the highlight is `accent`; the rest are `muted`. Variants: **a** columns; **b** horizontal with labels on the bars; **c** lollipops.

**10. `trend`** — change over time. `title 48, series 1–3 [{name 18, points 3–24 [{x 10, y}]}], suffix?, mark? {x, text 28, cue?}, source?`. Min 3.5 s.
- Title [0,0,6,1], plot [0,1.25,5.5,4]; series names at line ends in the last half cell. Same in V with a plot height of 3.5.
- Motion: axis 0.15; lines draw left to right in 1.2 s or up to `mark.cue`; dot and mark text there; then the line finishes.
- At most 4 x labels and 3 gridlines. Variants: **a** line; **b** filled area (one series); **c** first and last value only, as large numerals joined by the line.

**11. `share`** — parts of a whole, 2–5 parts. `title 48, parts[{label 18, value, cue?}], highlight, source?`. Min 3 s.
- W: title [0,1,2.5,2], figure [3,.5,3,5]. V/S: title [0,0,6,1.25], figure [.5,1.5,5,4].
- Motion: whole shown first in `muted` 0.10; parts split off by cue; highlight fills and its value counts in the centre.
- Variants: **a** donut; **b** 10×10 dots; **c** one stacked bar across the frame.

**12. `place`** — where we are, without a map. `name 28, region? 32, lat?, lon?, date? 24, fact? 60, image?`. Min 2.5 s.
- W: name [0,2,4,1.5], region and date [0,3.5,4,.75], coordinates [4,.5,2,1], fact [0,4.75,4,1]. V/S: coordinates [0,.5,5,.75], name [0,1.5,6,1.75], region and date [0,3.4,5.5,.75], fact [0,4.5,5.5,1].
- Motion: coordinate digits count to value in 0.8 s; crosshair lines meet at the name; name 0.4; fact +0.5.
- Variants: **a** graticule arcs with a crosshair at the right latitude; **b** postmark or luggage label; **c** image bleed with a field-note strip. Never draw an invented outline of a country.

**13. `diagram`** — parts and relations. `heading? 40, layout row|radial|stack, nodes 2–7 [{id, label 20, icon?, cue?}], edges ≤ 8 [{from, to, label? 16}]`. Min 1 s per node.
- The compiler places nodes; the model never gives positions. W: area [0,1,6,5]. V: `row` becomes a column; `radial` puts the first node at the centre and allows 5 around it, otherwise it becomes `stack`.
- Motion: node k at Bk; edges draw when both ends exist, 0.35 s; a pulse travels along each new edge once.
- Variants: **a** outlined shapes; **b** filled blocks with labels inside; **c** icons only with labels beneath (needs all icons).

**14. `callouts`** — details of one picture. `heading? 40, image? or icon?, points 1–4 [{x, y, text 32, cue?}]`. Min 1.3 s per point.
- W: picture [1.5,.5,3,5], labels in the side columns [0,…,1.5] and [4.5,…,1.5]. V: picture [0,1,6,2.75], numbered labels listed at [0,4,5.5,2]. S: picture [1,1,4,3], labels below.
- Motion: picture 0.10; per point: ring draws 0.25, leader 0.2, label; the picture zooms at most 1.15× towards the active point.
- Variants: **a** leaders and side labels; **b** spotlight: the rest of the picture dims 45%; **c** numbered pins and a list.

**15. `photo`** — 1–3 supplied images. `images 1–3, caption? 80, credit? 40`. Min 2 s.
- W: bleed, caption plate [0,4.75,3.5,1]. V: bleed, caption plate [0,4.5,5.5,1.25]. S: bleed, caption [0,5,5.5,1].
- Motion: image visible at 0.00 with a 4–8% pan for the whole clip; caption 0.5; images 2 and 3 land on beats or at equal intervals.
- Variants: **a** full bleed; **b** print on the ground with border and 1–3° tilt; **c** pair or triptych with hard edges.

**16. `split`** — before and after, or here and there. `a {image, label 20}, b {image, label 20}, cue?`. Min 3 s.
- W/S: halves side by side, bleed. V: stacked, bleed. Labels in the outer corners of the content box.
- Motion: `a` fills the frame; at the cue the edge travels to the middle in 0.7 s `inOut` and shows `b`; then holds.
- Variants: **a** straight edge; **b** 12° diagonal edge; **c** the edge crosses completely, so `b` replaces `a`.

**17. `countdown`** — one entry in a ranked list. `rank, title 32, note? 60, icon?, image?`. Min 2 s.
- W: rank [0,.5,2.5,5], title [2.75,1.5,3.25,2], note [2.75,3.75,3.25,1]. V/S: rank [0,0,4,2.5], title [0,2.75,6,1.75], note [0,4.75,5.5,1].
- Motion: the previous rank rolls to the new one in 0.35 s; title 0.25; note 0.6.
- Variants: **a** rolling numeral; **b** ticket or label shape; **c** numeral as a window onto the image.

**18. `code`** — editor or terminal. `title? 40, mode, lang? 12, code ≤ 600 and ≤ 12 lines, focus? ≤ 4 [{from, to, note? 44, cue?}]`. Min 3 s.
- Line width limit: 56 characters W, 38 S, 30 V. At those widths Overpass Mono fits at 28 `u` or more [T]. W: panel [0,.5,6,5]; with notes, panel [0,.5,4.25,5] and notes [4.5,.5,1.5,5], limit 40 characters. V/S: panel [0,.75,6,4], note [0,5,5.5,1].
- Motion: editor text appears by line, 0.05 s each; terminal input types, output appears whole after 0.3 s; focused lines stay `ink` on a band, others `muted`.
- Colour: 3 classes only (keyword, string, comment). Variants: **a** panel; **b** no panel, code on the ground; **c** the focused lines enlarged alone.

**19. `lowerThird`** — name strip over footage, transparent ground. `name 28, role? 40`. Length 3–6 s.
- W: [0,4.75,3,1.25]. V: [0,4.75,5.5,1.25]. S: [0,4.75,4.5,1.25]. Moves above the caption band when captions are on.
- Motion: plate wipes 0.35 s; name 0.12; role 0.25; exit in reverse, 0.25 s in total.
- Variants: **a** plate; **b** rule and text with a shadowless backing; **c** tab attached to the frame edge.

**20. `end`** — close. `line 48, cta? 32, handle? 32, logo?`. Min 3 s.
- Line [0,1.5,6,2], call to action [0,4,4,.75], handle [0,5,4,.5], logo [5,0,1,1] (V: logo [0,0,1.5,1]).
- Motion: line 0.10; call to action 0.7; then a dead hold of at least 2 s. Exempt from the static rule.
- Variants: **a** type only; **b** the opening title's composition returns, resolved; **c** logo-led.

If no images exist, `photo` and `split` are removed from the catalogue shown to the model, and `callouts` requires `icon`. The remaining 18 need no assets.

### 4.3 Keeping 20 minutes varied

At about 19 spoken words per scene [S3] and an assumed 150 words per minute, a scene lasts about 7.6 s and 20 minutes needs about 158 scenes. With 20 templates × 3 variants, each pair is used 2.6 times on average; mirror and three grounds separate the repeats further.

The picker is deterministic. For each clip in order, seeded by project id:

1. Drop variants whose requirements fail or whose text does not fit.
2. Take the least recently used variant of the template, then the least recently used mirror state.
3. Ground: follow the cycle `base, base, alt, base, base, accent`, but keep the ground for `continues` clips and restart at `alt` for `chapter`.
4. Entrance: rotate through the theme's three title entrances.

A user's manual choice is stored in the clip and always wins. The planner is told the last six templates used.

## 5. Themes

Look comes from a physical medium, not from effects. HyperFrames warns that Inter, Space Grotesk, Instrument Serif, Geist and JetBrains Mono are where generated design lands [S3]; none is used. Also banned: purple–blue gradients, neon glow on black, glass cards, drop shadows on text, icons in circles, emoji as icons, cream paper with a terracotta accent.

All font families below are marked OFL in the Google Fonts repository [T]. In all 18 grounds, `ink`, `muted` and `onAccent` text measure at least 4.8:1, and `accent` at least 4.5:1, on both `bg` and `surface` [T]. `accent2` is for shapes only.

| Theme | Display / text | Shapes | Texture | Motion character | Emphasis | Good for |
|---|---|---|---|---|---|---|
| **newsprint** | Besley 900 / Libre Franklin 500 | Double rules, square corners, slabs | Halftone dots 10%, paper grain | Entrances held at 12 fps; `wipe`, `stamp`, `mask-up`; tempo 1.0 | Yellow marker swipe | Investigations, history, news |
| **signal** | Overpass 900 / Overpass 600 | Thick route lines, 45° bends, ring stations | None; flat | `slide-left`, `draw`, `wipe`; `inOut`; no overshoot; tempo 0.9 | Word on a solid plate | How-to, process, travel, policy |
| **herbarium** | Young Serif 400 / Karla 500 | Botanical line drawings, open outlines | Fine paper fibre 4% | `draw`, `mask-up`, `fade`; `soft`; tempo 1.25 | Drawn underline | Science, nature, health, food |
| **riso** | Bricolage Grotesque 800 / Figtree 500 | Overlapping discs and blobs, multiply inks | Coarse grain; second ink offset 3 `u` | `scale` with `back`, `stamp`, `slide-up`; inks land 0.06 s apart; tempo 0.8 | Second ink printed off-register | Reels, culture, education, launches |
| **bench** | Martian Mono 700 / Rethink Sans 500 | Instrument panels, tick rulers, radius 8 | None; ruled ticks | `type`, `wipe`, `none`; `linear` and `out`; tempo 0.85 | Bracketed `[word]` in accent | Software, engineering, AI, finance |
| **nocturne** | Gloock 400 / Albert Sans 400 | Hairlines 2 `u`, thin circles, large empty areas | Radial light, vignette | Word `fade`, slow `mask-up`, `draw`; tempo 1.4 | Colour change only | Documentary, biography, essays |

`code` uses Overpass Mono in all themes.

Palettes, in the order `bg surface ink muted accent onAccent accent2`:

| Theme | base | alt | accent |
|---|---|---|---|
| newsprint | `#DADCD6 #ECEDE8 #15181A #4C5255 #B0201C #FFFFFF #FFD21F` | `#15181A #23282B #ECEDE8 #A9AFB0 #FFD21F #15181A #E8564F` | `#FFD21F #FFE372 #15181A #4D4310 #15181A #FFD21F #B0201C` |
| signal | `#FFFFFF #EDEFF2 #0B0B0C #565B63 #0A54C9 #FFFFFF #F7B500` | `#0A3B8F #0E45A5 #FFFFFF #BFD2F5 #F7B500 #0B0B0C #FFFFFF` | `#F7B500 #FFD155 #0B0B0C #4F3B00 #0B0B0C #F7B500 #0A3B8F` |
| herbarium | `#12382C #1C4B3C #F0F3DF #A9C2AC #FF9A7B #12382C #E3C766` | `#E4EAD0 #F3F6E6 #12382C #4A6656 #A93A22 #FFFFFF #C99A1E` | `#FF9A7B #FFB9A2 #12382C #5B3227 #12382C #FF9A7B #F0F3DF` |
| riso | `#F6F4FA #ECE9F5 #1F2A9C #5A60A8 #CF0E55 #FFFFFF #FF7FA8` | `#1F2A9C #2E3AB8 #F6F4FA #C3C8F5 #FF9DBB #1F2A9C #FFFFFF` | `#FF7FA8 #FFA6C2 #171F7A #3D2A6B #171F7A #FFFFFF #F6F4FA` |
| bench | `#C9CEC8 #DDE1DB #161A18 #434A46 #9A2D00 #FFFFFF #2C5E57` | `#1D2621 #2A352F #D9E8C4 #93A68A #FF8A3D #1D2621 #7FC6B8` | `#E8590C #FF7A33 #120A05 #2E1405 #120A05 #FFFFFF #FFE3D1` |
| nocturne | `#24090F #38121A #F3E4D3 #BF9F91 #E2A93F #24090F #C8573F` | `#0E1416 #1A2326 #EFE6DA #9AA5A5 #E2A93F #0E1416 #7FA8A3` | `#E2A93F #EFC374 #24090F #5A3410 #24090F #E2A93F #F3E4D3` |

Accent placement: at most one accent-coloured text element at a time. On a full-screen dark ground use a radial light, not a linear gradient, because linear ones band under H.264 [S3].

**Fonts.** Bundle the TTF files and load the same files in both places: `FontFace` in the browser and `GlobalFonts.registerFromPath` on the server. Variable weights work through `ctx.font` weight on the server [T]. Never rely on system fallback: Devanagari text set in a Latin theme font differed by 6–13% between the two renderers, and by 0.00% when Noto Sans Devanagari was named explicitly [T]. Split text into script runs and name a bundled Noto font for each.

**Brand override:** a brand kit may replace colours and fonts. The compiler recomputes `muted` and `onAccent` until they reach 4.5:1.

## 6. Lint

Rules run after compile, on boxes and measured glyph bounds, at these times: each entrance's end, the clip midpoint and the last frame. Only `contrast` over images needs pixels, from a 320 px wide render.

| Rule | Warn | Error | Automatic fix, then message to the model |
|---|---|---|---|
| `schema` | – | zod fails | Path, limit and actual value |
| `text-overflow` | – | Does not fit at floor size and max lines | Shrink to floor; then "Shorten `title` from 61 to at most 44 characters" (the number is found by measuring) |
| `text-small` | Body under 36 `u` | Any text under 28 `u` | Raise size |
| `safe-zone` | – | Text ink more than 2 px outside the content box or in the rail | Clamp the box |
| `caption-clash` | – | Text enters the caption band | Use the captions-on box |
| `overlap` | Text over an unrelated shape by > 10% of the text area | Two texts overlap by > 2% of the smaller | "Move `lab` or `note`; free cells: x 4–6, y 0–2" |
| `contrast` | – | Under 4.5:1; under 3:1 for text ≥ 56 `u` | Swap `ink`/`onAccent`; over an image use the worst 10% of pixels and add a plate |
| `read-time` | Short by > 0.25 s | Short by > 1.0 s | Extend the clip if unnarrated; else name the longest text to cut |
| `density` | > 28 words visible (V: 20) | > 42 (V: 30) | "Split into two clips". `code` and `quote` are exempt |
| `static` | Nothing changes for > 4 s (V, S: 2.5 s) | > 8 s (V, S: 5 s) | "Add an item with a cue near 6.2 s, or split". Nocturne ×1.5; `end` and the last 3 s of the video are exempt |
| `late-start` | Only ground visible after 0.4 s | First clip has no readable text or subject at frame 0 (V) | Show the title settled at frame 0 |
| `cue-miss` | Phrase not in this clip's narration | – | Falls back to even spacing; sends the actual narration text |
| `beat-crowd` | Two items under 0.25 s apart | Last item lands under 0.8 s before the end | Spread, or move the cut |
| `repeat` | Same template 3 clips in a row without `continues`; same template + variant within 6 clips; one template > 20% of any 30 clips | Two identical contents | Change variant; else suggest three templates that accept the content |
| `same-entrance` | One preset for > 60% of layers over 10 clips, or 4 clips in a row opening the same way | – | Rotate the entrance |
| `flash` | – | More than 3 full-screen light–dark changes in any second (WCAG 2.3.1 limit [S18]) | Lengthen the changes |
| `data` | Number on screen not found in brief, narration or source notes | `%` shares do not total 100 ± 1; `highlight` or `mark.x` matches no item; duplicate node id; edge to a missing node | Exact mismatch |
| `verbatim` | ≥ 8 visible words, and > 80% are the words being spoken | – | "Reduce to a label". `quote` is exempt |
| `glyph` | – | No bundled font has the character | Switch font run; else name the character |
| `image-res` | Enlarged > 1.5× | > 2.5× | Use a framed variant |
| `empty` | Content covers < 25% of the content box after settling | – | Use a larger variant. Nocturne exempt |
| `limits` | More than 2 raw hex colours | Layer totals exceeded | Replace with nearest token |

Basis for the numbers: HyperFrames flags dead stretches over 3 s, defaults to 2 s for its keeps-moving check, and wants 0.5 s + 0.3 s per word for a line that must be read [S3]. The contrast limits are WCAG AA [S19]; the 56 `u` definition of "large" is ours [D]. The `repeat`, `density`, `empty` and `static` thresholds are starting points [U].

**Read-time algorithm** [T]. It assumes the viewer reads texts one after another:

```js
// reveals: [{ t: seconds when settled, words }], exit: when the text leaves
let clock = 0
for (const r of reveals.sort((a, b) => a.t - b.t)) clock = Math.max(clock, r.t) + 0.3 * r.words
const shortBy = Math.max(0, clock + 0.5 - exit)
```

Text whose words are being spoken at that moment counts at 0.15 s per word [U].

**Static check** needs no rendering: collect the active intervals of every entrance, exit, keyframe span, counter, chart build, pan and attention change, then find the longest gap.

**Feedback format**, sorted by severity, at most 8 items, one object each:

```json
{"rule":"text-overflow","severity":"error","clip":"c14","path":"content.items.2.text","got":57,"limit":44,"fix":"Shorten to at most 44 characters."}
```

Loop: compile → auto-fix → lint → send only failing clips → repeat at most twice. If errors remain: drop optional fields; then try the other variants; then convert to `quote` variant b with the clip's shortest text. Never cut text mid-phrase, and always render something. Warnings go to the model once and never block export.

## 7. Narration drives time

### 7.1 Input

`words: [{ w, s, e }]` for each clip, in clip seconds. For synthetic speech, align the *script* tokens with their times, so numbers and names keep the written spelling. For uploaded audio, use the transcript tokens. The timing source is outside this document.

### 7.2 From words to clips

- Cut at sentence ends, else at clause ends. Target 3–9 s and about 19 words in 16:9; 1.5–4 s in 9:16. HyperFrames advises about 19 words per explainer scene, and shots of 1–2 s with a beat every 2–4 s for vertical [S3].
- Place the cut in the middle of the pause if it is ≥ 0.25 s, else 0.10 s before the next word.
- A sentence that names 3 or more things is one multi-item clip, not several clips.

### 7.3 From words to beats

1. Normalise cue and words: lower case, letters and digits only (Unicode).
2. Search forward from the end of the previous match, so order is kept and repeated words resolve to the right one.
3. Start the entrance **0.12 s before the first cue word**. With the `out` curve a 0.4 s entrance is 80% complete after 0.09 s, so the item is effectively there as the word begins.
4. Items without a match are spread between their neighbours and reported as `cue-miss`.
5. Keep at least 0.25 s between items.

Why early rather than late: ITU-R BT.1359 puts the detectability limits at sound 45 ms ahead of picture and 125 ms behind it [S20]. A late picture is noticed sooner than an early one. That standard concerns audio/video sync, so applying it to graphics is our inference.

| Element | Anchor |
|---|---|
| List item, node, step, event | First word of its cue |
| Counter | *Ends* on the last word of the number; length 0.6–1.6 s |
| Bar or share part | Growth starts at its cue and ends with the spoken value |
| Trend line | Reaches `mark.x` at the mark's cue |
| Emphasis | The emphasised word's own start |
| Quote | Every word at its own start |
| Title, heading | 0.10 s; not tied to words |
| Chapter, number landing | Also export the time as a sound-effect marker |

Rules for the model: a cue is 1–6 consecutive words copied from this clip's narration; choose the word that names the thing, not the sentence opening; put cues in spoken order; do not write seconds when there is narration.

**No narration:** first item at 0.35 s, last at 1.2 s before the end, others spread evenly, each interval at least the read time of the item before it. If music beats are known, move a time to the nearest beat when it is within 0.08 s [D].

**Narration changes:** cues are stored, times are not, so a new voice take re-times the graphics with no model call. Only `cue-miss` clips go back to the model.

**Captions:** hidden during `quote`. Elsewhere captions carry the sentence and graphics carry labels. Mayer's redundancy effect is reported as small (median 0.10, secondary source [S13]), so `verbatim` is a warning only.

### 7.4 Reference resolver

Written for this document and run against three cases: all cues found, one missing, no narration [T].

```js
const norm=s=>s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu,'')
export function resolveCues(items,words,dur,{lead=.12,first=.35,tail=1.2,gap=.25}={}){
  const w=words.map(x=>norm(x.w));let from=0
  const t=items.map(it=>{ if(it.at!=null)return it.at
    const q=(it.cue??'').split(/\s+/).map(norm).filter(Boolean); if(!q.length)return null
    for(let i=from;i+q.length<=w.length;i++)if(q.every((s,k)=>w[i+k]===s)){from=i+q.length;return Math.max(0,words[i].s-lead)}
    return null})
  const miss=items.flatMap((it,i)=>it.cue&&it.at==null&&t[i]==null?[i]:[])
  const end=Math.max(first,dur-tail)
  for(let i=0;i<t.length;i++)if(t[i]==null){ // spread unresolved runs between known neighbours
    let j=i;while(j<t.length&&t[j]==null)j++
    const a=i?t[i-1]:first,b=j<t.length?t[j]:end,n=j-i
    for(let k=0;k<n;k++)t[i+k]=i?a+(b-a)*(k+1)/(n+(j<t.length?1:0)):a+(b-a)*k/Math.max(1,j<t.length?n:n-1)
  }
  for(let i=1;i<t.length;i++)t[i]=Math.max(t[i],t[i-1]+gap)
  return {t,miss}
}
```

## 8. What was tested

In a scratch directory with Node 26, `@napi-rs/canvas` 1.2.1, zod 4.6.7 and Playwright's headless Chromium on Linux:

| Test | Result |
|---|---|
| Width in Chromium vs `@napi-rs/canvas`: 14 fonts × 5 Latin strings, 96 px | Default: up to 0.77% apart. `geometricPrecision`: 65 of 70 within 0.05%; worst 0.86% |
| Feature support on the server | Variable weights, `letterSpacing` in `measureText`, `filter`, dash reveal on `Path2D`, clip all work |
| Cost per 1080p frame, one thread | Ground + 3 text lines 0.8 ms; same 3 lines blurred 54.5 ms; tiled grain 1.0 ms; readback 0.9 ms |
| Text fit | §3.3 limits pass in all six display fonts with long-word English |
| Contrast | All 18 grounds pass |
| Schema size as JSON Schema with `$defs` | 20 templates 16 k characters; layers 12 k; one template about 0.56 k |
| Theme look | A 6 × 3 contact sheet of one title was rendered and inspected; the six are clearly different. The right and lower areas looked empty where the ornament was small, which is why `empty` exists |

**Not tested:** the 20 layouts and 60 variants as rendered frames; any cheap model filling the schema; Safari, Firefox or macOS text widths; long exports; lint thresholds on real videos.

Two wrap risks remain even with `geometricPrecision`. A few strings still differed by up to 0.86%, so the exporter should store line breaks from the server compile and the preview should use them when present; until then, wrap at 99% of the box width.

## 9. Build order

1. Layer schema, `draw`, easing, presets, font loading, plus one test comparing browser and server line breaks.
2. `newsprint` and `title`, `number`, `bullets`, `quote`, `bars`, `process`. Run one 60 s narrated video end to end.
3. Lint: `text-overflow`, `overlap`, `contrast`, `read-time`, `static`, `cue-miss`. Add the repair loop.
4. Other themes and templates, variants b and c, then the repetition rules.

Left out on purpose: state machines, expressions, 3D, particle systems, nested groups, shared-element morphs between clips, real map outlines. Add each only when a real video needs it.

## 10. Sources

Accessed 2026-12-27. "Search summary" means only a search result was read, not the page.

- [S1] Code2Video, Table 11, anchor ablation (6×6: 82.8 element layout, 65.6 attractiveness): <https://arxiv.org/html/2510.01174v1>
- [S2] HyperFrames repository and licence: <https://github.com/heygen-com/hyperframes>
- [S3] HyperFrames skill references read directly: [motion](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/references/motion.md), [look](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/references/look.md), [vertical](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/references/types/vertical.md), [explainer](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/references/types/explainer.md), [data](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/references/types/data.md), [lint and check](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-cli/references/lint-validate-inspect.md). Its numbers are one vendor's measurements and advice, not independent research
- [S4] Remotion skills, [timing](https://github.com/remotion-dev/skills/blob/main/skills/remotion-markup/timing.md) and [measuring text](https://github.com/remotion-dev/skills/blob/main/skills/remotion-markup/measuring-text.md)
- [S5] Remotion skills, [video layout](https://github.com/remotion-dev/skills/blob/main/skills/remotion-create/video-layout.md) and [multi-scene video](https://github.com/remotion-dev/skills/blob/main/skills/remotion-markup/multi-scene-video.md)
- [S6] Motion Canvas, time events: <https://motioncanvas.io/docs/time-events>
- [S7] Lottie specification, layers: <https://lottie.github.io/lottie-spec/latest/specs/layers/>
- [S8] Rive on Lottie (vendor comparison; search summary): <https://rive.app/blog/rive-as-a-lottie-alternative>
- [S9] Rive data binding (search summary): <https://rive.app/docs/runtimes/data-binding>
- [S10] Range selector, Maxon help and Adobe community (search summary; Adobe's own page refused access): <https://help.maxon.net/ag/en-us/Content/html/Range_selector.html>
- [S11] TheoremExplainAgent: <https://arxiv.org/html/2502.19400v2>
- [S12] Script-to-video tools (search summary): <https://pictory.ai/ai-video-creator-from-script>, <https://fliki.ai/features/script-to-video>
- [S13] Signalling meta-analysis: <https://rex.libraries.wsu.edu/esploro/outputs/journalArticle/A-meta-analysis-of-signaling-principle-in/99900601052901842>; segmenting meta-analysis: <https://www.doi.org/10.1007/S10648-018-9456-4>; redundancy figure from a handout: <https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf> (all search summaries)
- [S14] PremiumBeat, replicating the Vox look: <https://www.premiumbeat.com/blog/replicating-vox-motion-graphic/>
- [S15] EBU R95 (search summary): <https://tech.ebu.ch/docs/r/r095.pdf>
- [S16] Reels margins, third-party; Meta's page was not reached: <https://www.lilachbullock.com/instagram-reels-safe-zone/>
- [S17] Lucide licence (search summary): <https://lucide.dev/license>
- [S18] WCAG 2.2, three flashes: <https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html>. The full rule also allows flashes below an area and luminance threshold; ours is stricter
- [S19] WCAG 2.2, contrast minimum: <https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html>
- [S20] ITU-R BT.1359-1 (search summary): <https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf>

## Appendix A. zod source

```js
import {z} from 'zod'
const O=z.strictObject, S=n=>z.string().min(1).max(n), N=(a,b)=>z.number().min(a).max(b)
const Id=z.string().regex(/^[a-z][a-z0-9-]{0,23}$/)
const Color=z.union([z.enum(['bg','surface','ink','muted','accent','accent2','onAccent']),z.string().regex(/^#[0-9a-fA-F]{6}$/)])
const Half=(a,b)=>N(a,b).multipleOf(.5)
const Box=O({x:Half(-6,12),y:Half(-6,12),w:Half(.5,12),h:Half(.5,12)})
const Ease=z.enum(['out','soft','inOut','in','linear','back','spring'])
const Anim=O({preset:z.enum(['none','fade','slide-up','slide-down','slide-left','slide-right','scale','wipe','mask-up','draw','type','stamp']),dur:N(.1,2).optional(),ease:Ease.optional(),by:z.enum(['block','line','word','char']).optional(),stagger:N(0,.5).optional()})
const Key=O({t:N(0,600),x:N(-12,12).optional(),y:N(-12,12).optional(),scale:N(0,4).optional(),rotate:N(-360,360).optional(),opacity:N(0,1).optional(),ease:Ease.optional()})
const base={id:Id,at:N(0,600).optional(),cue:S(60).optional(),until:N(0,600).optional(),enter:Anim.optional(),exit:Anim.optional(),keys:z.array(Key).min(2).max(6).optional(),opacity:N(0,1).optional(),rotate:N(-180,180).optional(),bleed:z.boolean().optional()}
const paint={fill:Color.optional(),stroke:Color.optional(),strokeW:N(1,40).optional()}
const Role=z.enum(['hero','title','heading','quote','body','label','caption','code'])
const End=z.union([Id,O({x:Half(-6,12),y:Half(-6,12)})])
const Rect=O({...base,type:z.literal('rect'),box:Box,...paint,radius:N(0,200).optional()})
const Ellipse=O({...base,type:z.literal('ellipse'),box:Box,...paint})
const Path=O({...base,type:z.literal('path'),box:Box,d:z.string().max(800).regex(/^[MmLlHhVvCcSsQqTtAaZz0-9eE\s,.+-]+$/),...paint})
const Line=O({...base,type:z.literal('line'),from:End,to:End,bow:N(-1,1).optional(),arrow:z.enum(['none','end','both']).optional(),dashed:z.boolean().optional(),stroke:Color.optional(),strokeW:N(1,40).optional()})
const Text=O({...base,type:z.literal('text'),box:Box,text:S(400),role:Role,color:Color.optional(),align:z.enum(['left','center','right']).optional(),valign:z.enum(['top','middle','bottom']).optional(),maxLines:z.int().min(1).max(14).optional()})
const Image=O({...base,type:z.literal('image'),box:Box,asset:S(64),fit:z.enum(['cover','contain']).optional(),focus:O({x:N(0,1),y:N(0,1)}).optional(),pan:z.enum(['none','in','out','left','right']).optional(),treat:z.enum(['none','mono','duotone','print']).optional(),radius:N(0,200).optional()})
const Icon=O({...base,type:z.literal('icon'),box:Box,name:S(40),color:Color.optional()})
const Datum=O({label:S(18),value:z.number(),cue:S(60).optional()})
const Chart=O({...base,type:z.literal('chart'),box:Box,kind:z.enum(['bar','hbar','line','donut','dots']),data:z.array(Datum).min(2).max(24),prefix:z.string().max(3).optional(),suffix:z.string().max(6).optional(),decimals:z.int().min(0).max(2).optional(),highlight:S(18).optional()})
const Counter=O({...base,type:z.literal('counter'),box:Box,from:z.number().optional(),to:z.number(),decimals:z.int().min(0).max(2).optional(),prefix:z.string().max(3).optional(),suffix:z.string().max(6).optional(),role:Role.optional(),color:Color.optional(),align:z.enum(['left','center','right']).optional()})
const leaf=[Rect,Ellipse,Path,Line,Text,Image,Icon,Chart,Counter]
const Group=O({...base,type:z.literal('group'),box:Box,clip:z.boolean().optional(),stagger:N(0,1).optional(),layers:z.array(z.discriminatedUnion('type',leaf)).min(1).max(12)})
export const Layer=z.discriminatedUnion('type',[...leaf,Group])
const Ground=z.enum(['base','alt','accent','none'])
export const LayersClip=O({kind:z.literal('layers'),ground:Ground.optional(),layers:z.array(Layer).min(1).max(24)})
const cue=S(60).optional(),source=S(60).optional(),icon=S(40).optional(),asset=S(64)
const Side=O({label:S(20),value:S(10).optional(),points:z.array(S(36)).max(4).optional(),cue})
export const T={
title:O({kicker:S(24).optional(),title:S(48),subtitle:S(80).optional(),image:asset.optional()}),
chapter:O({number:z.int().min(1).max(99),title:S(40)}),
quote:O({text:S(140),who:S(32).optional(),role:S(40).optional(),image:asset.optional()}),
bullets:O({heading:S(40),items:z.array(O({text:S(48),icon,cue})).min(2).max(5)}),
number:O({value:z.number(),from:z.number().optional(),prefix:z.string().max(3).optional(),suffix:z.string().max(6).optional(),decimals:z.int().min(0).max(2).optional(),label:S(48),context:S(80).optional(),source,cue}),
compare:O({heading:S(40).optional(),left:Side,right:Side,winner:z.enum(['left','right']).optional()}),
timeline:O({heading:S(40).optional(),events:z.array(O({when:S(10),text:S(40),cue})).min(3).max(6)}),
process:O({heading:S(40).optional(),steps:z.array(O({title:S(22),note:S(44).optional(),icon,cue})).min(3).max(6),loop:z.boolean().optional()}),
bars:O({title:S(48),data:z.array(Datum).min(2).max(8),prefix:z.string().max(3).optional(),suffix:z.string().max(6).optional(),highlight:S(18).optional(),note:S(48).optional(),source}),
trend:O({title:S(48),series:z.array(O({name:S(18),points:z.array(O({x:S(10),y:z.number()})).min(3).max(24)})).min(1).max(3),suffix:z.string().max(6).optional(),mark:O({x:S(10),text:S(28),cue}).optional(),source}),
share:O({title:S(48),parts:z.array(Datum).min(2).max(5),highlight:S(18),source}),
place:O({name:S(28),region:S(32).optional(),lat:N(-90,90).optional(),lon:N(-180,180).optional(),date:S(24).optional(),fact:S(60).optional(),image:asset.optional()}),
diagram:O({heading:S(40).optional(),layout:z.enum(['row','radial','stack']),nodes:z.array(O({id:Id,label:S(20),icon,cue})).min(2).max(7),edges:z.array(O({from:Id,to:Id,label:S(16).optional()})).max(8).optional()}),
callouts:O({heading:S(40).optional(),image:asset.optional(),icon,points:z.array(O({x:N(0,1),y:N(0,1),text:S(32),cue})).min(1).max(4)}),
photo:O({images:z.array(asset).min(1).max(3),caption:S(80).optional(),credit:S(40).optional()}),
split:O({a:O({image:asset,label:S(20)}),b:O({image:asset,label:S(20)}),cue}),
countdown:O({rank:z.int().min(1).max(100),title:S(32),note:S(60).optional(),icon,image:asset.optional()}),
code:O({title:S(40).optional(),mode:z.enum(['editor','terminal']),lang:S(12).optional(),code:S(600),focus:z.array(O({from:z.int().min(1),to:z.int().min(1),note:S(44).optional(),cue})).max(4).optional()}),
lowerThird:O({name:S(28),role:S(40).optional()}),
end:O({line:S(48),cta:S(32).optional(),handle:S(32).optional(),logo:asset.optional()})}
export const TemplateClip=z.discriminatedUnion('template',Object.entries(T).map(([k,c])=>O({kind:z.literal('template'),template:z.literal(k),continues:z.boolean().optional(),variant:z.enum(['a','b','c']).optional(),ground:Ground.optional(),content:c})))
```

Notes: generate per-template JSON Schema with `z.toJSONSchema(T[name], { reused: 'ref' })`. Some provider structured-output modes ignore or reject length and range keywords [U], so always validate again on the server.
