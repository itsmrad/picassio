import { z } from "zod";
import { backdrop } from "../art.ts";
import { photoPrint } from "../photos.ts";
import { fillBox, line } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { photoId, readingMs, template, words } from "../template.ts";
import { drawLayout, layout, text } from "../text.ts";

const Content = z.strictObject({
  quote: words(170),
  who: words(40),
  role: words(50).optional(),
  image: photoId.optional(),
});
type Content = z.infer<typeof Content>;

export const quote = template({
  id: "quote",
  title: "Quote",
  useFor: "Words someone said or wrote, with their name.",
  variants: {
    page: "large text under a great quotation mark",
    strips: "every line on its own strip of colour",
    portrait: "beside a photo of the speaker, needs `image`",
  },
  content: Content,
  example: {
    quote: "We did not cross the desert. We learned to *live in it*, one well at a time.",
    who: "Salma Idrissi",
    role: "Guide and mapmaker",
  },
  minMs: 2600,
  idealMs: (c) => Math.max(3600, readingMs(c)),
  suits: (c) => (c.image ? ["portrait"] : ["page", "strips"]),
  overlay: true,
  draw(s, c) {
    if (s.variant === "strips") strips(s, c);
    else page(s, c);
  },
});

/** The name arrives when the quote has been said, but never later than most of the way through. */
const nameAt = (s: Stage) => Math.min(s.durationMs * 0.55, s.after(1500));

function signature(s: Stage, c: Content, box: Box, at: number) {
  const { colors, u } = s;
  const y = box.y + 4 * u;
  line(
    s,
    [
      { x: s.rtl ? box.x + box.w : box.x, y },
      { x: s.rtl ? box.x + box.w - 90 * u : box.x + 90 * u, y },
    ],
    {
      color: colors.accent,
      width: 9 * u,
      progress: s.grow(at, 360),
      cap: "butt",
    },
  );
  const [who, role] = split(
    { ...box, y: box.y + 26 * u, h: box.h - 26 * u },
    "rows",
    [1, c.role ? 0.8 : 0.001],
    2 * u,
  );
  text(
    s,
    c.who,
    who!,
    { role: "heading", max: s.fitted ? 72 : 58, maxLines: 1 },
    { at: at + 80, enter: "mask" },
  );
  if (c.role)
    text(
      s,
      c.role,
      role!,
      { role: "label", maxLines: 2, color: colors.muted },
      { at: at + s.after(260), enter: "fade" },
    );
}

function page(s: Stage, c: Content) {
  const { u, colors, safe } = s;
  const picture = s.variant === "portrait" ? s.image(c.image) : null;
  const wide = s.shape === "wide";
  backdrop(s);
  let body = safe;
  if (picture) {
    const [photo, rest] = wide
      ? split(safe, "columns", [0.62, 1], 90 * u)
      : split(safe, "rows", [0.6, 1], 44 * u);
    body = rest!;
    photoPrint(s, picture, photo!, { at: 0, tilt: wide ? -1.6 : 1.4 });
  }
  const [mark, words, sign] = split(
    body,
    "rows",
    picture ? [0.001, 1, 0.3] : [s.pick(0.24, 0.2), 1, s.pick(0.26, s.phone ? 0.34 : 0.24)],
    18 * u,
  );
  const said = layout(s, c.quote, words!, {
    role: "quote",
    max: s.fitted ? s.pick(230, 200, 190) : s.pick(112, 104, 92),
    valign: "middle",
  });
  // The mark and the name stay close to a short quote.
  if (s.fitted) {
    mark!.y = Math.max(mark!.y, said.box.y - mark!.h);
    sign!.y = Math.min(sign!.y, said.box.y + said.box.h + 40 * u);
  }
  if (!picture)
    text(
      s,
      s.rtl ? "”" : "“",
      { ...mark!, h: mark!.h * 2.2 },
      {
        role: "hero",
        max: s.pick(520, 520, 420),
        maxLines: 1,
        align: s.rtl ? "right" : "left",
        color: colors.accentText,
      },
      { at: 0, enter: "mask", prop: true },
    );
  drawLayout(s, said, { at: 160, enter: "fade", by: "word", stagger: 55 });
  signature(s, c, sign!, nameAt(s));
}

function strips(s: Stage, c: Content) {
  const { u, colors, ctx, safe } = s;
  backdrop(s);
  const [words, sign] = split(safe, "rows", [1, s.pick(0.24, 0.2)], 30 * u);
  const pad = 22 * u;
  const l = layout(
    s,
    c.quote.replaceAll("*", ""),
    { x: words!.x + pad, y: words!.y, w: words!.w - pad * 2, h: words!.h },
    {
      role: "quote",
      max: s.fitted ? s.pick(190, 170, 160) : s.pick(100, 96, 86),
      valign: "middle",
      on: colors.accent,
      color: colors.onAccent,
    },
  );
  if (s.fitted) sign!.y = Math.min(sign!.y, l.box.y + l.box.h + 50 * u);
  const { ctx: canvas } = s;
  canvas.save();
  l.lines.forEach((row, i) => {
    const p = s.grow(100 + s.after(i * 130), 460);
    if (p <= 0) return;
    const y = l.box.y + i * l.lineHeight;
    fillBox(
      ctx,
      { x: row.x - pad, y: y + 3 * u, w: (row.width + pad * 2) * p, h: l.lineHeight - 6 * u },
      colors.accent,
    );
  });
  canvas.restore();
  drawLayout(s, l, { at: 200, enter: "wipe", stagger: 130, length: 460 });
  signature(s, c, sign!, nameAt(s));
}
