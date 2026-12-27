import { z } from "zod";
import { backdrop } from "../art.ts";
import { fillBox, roundRect } from "../shapes.ts";
import { template, words } from "../template.ts";
import { drawLayout, layout } from "../text.ts";

export const lowerThird = template({
  id: "lowerThird",
  title: "Lower third",
  useFor: "Name a person, place, or thing over footage.",
  variants: {
    plate: "name on a solid block, role below",
    bar: "one block with an accent edge",
    tab: "a tab that grows from the side of the frame",
  },
  content: z.strictObject({ name: words(34), role: words(48).optional() }),
  example: { name: "Mira Halvorsen", role: "Bridge engineer, North Harbour" },
  minMs: 2000,
  idealMs: () => 4000,
  ground: "none",
  overlay: true,
  ownPlate: true,
  draw(s, c) {
    backdrop(s);
    const { u, colors, safe, ctx } = s;
    const leaving = s.durationMs - s.after(320);
    const out = s.t > leaving ? 1 - s.progress(leaving, 300) ** 2 : 1;
    const pad = 30 * u;
    const room = { ...safe, w: safe.w * s.pick(0.5, 0.94, 0.8), h: 120 * u };
    const name = layout(
      s,
      c.name,
      { ...room, w: room.w - pad * 2 },
      {
        role: "heading",
        max: 74,
        maxLines: 1,
        color: s.variant === "plate" ? colors.onAccent : colors.ink,
        on: s.variant === "plate" ? colors.accent : colors.bg,
      },
    );
    const role = c.role
      ? layout(
          s,
          c.role,
          { ...room, w: room.w - pad * 2, h: 60 * u },
          { role: "label", maxLines: 1, color: colors.ink },
        )
      : null;
    const nameHeight = name.box.h + 26 * u;
    const roleHeight = role ? role.box.h + 22 * u : 0;
    const bottom = safe.y + safe.h;
    const top = bottom - nameHeight - roleHeight;
    const p = s.grow(0, 460) * out;
    const later = s.grow(140, 420) * out;
    const place = (l: typeof name, x: number, y: number) => ({
      ...l,
      words: l.words.map((w) => ({ ...w, x: w.x - l.room.x + x })),
      lines: l.lines.map((r) => ({ ...r, x: r.x - l.room.x + x })),
      box: { ...l.box, x: l.box.x - l.room.x + x, y },
      room: { ...l.room, x, y, h: l.box.h },
    });
    const reveal = (box: { x: number; y: number; w: number; h: number }, draw: () => void) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip();
      draw();
      ctx.restore();
    };
    const radius = Math.min(s.theme.shape.radius, 22) * u;

    if (s.variant === "plate") {
      const first = { x: safe.x, y: top, w: (name.box.w + pad * 2) * p, h: nameHeight };
      const second = {
        x: safe.x,
        y: top + nameHeight,
        w: role ? (role.box.w + pad * 2) * later : 0,
        h: roleHeight,
      };
      if (role)
        reveal(second, () => {
          fillBox(ctx, second, colors.bg);
          drawLayout(s, place(role, safe.x + pad, second.y + 11 * u), {
            at: s.after(200),
            enter: "fade",
          });
        });
      reveal(first, () => {
        fillBox(ctx, first, colors.accent);
        drawLayout(s, place(name, safe.x + pad, top + 13 * u), { at: s.after(110), enter: "mask" });
      });
      return;
    }
    const width = Math.max(name.box.w, role?.box.w ?? 0) + pad * 2;
    const height = nameHeight + roleHeight + 28 * u;
    const y = bottom - height;
    if (s.variant === "tab") {
      const box = { x: -radius, y, w: (safe.x + width + radius) * p, h: height };
      ctx.fillStyle = colors.bg;
      roundRect(ctx, box, radius + 10 * u);
      ctx.fill();
      reveal(box, () => {
        fillBox(ctx, { x: 0, y, w: safe.x * 0.62, h: height }, colors.accent);
        drawLayout(s, place(name, safe.x + pad * 0.4, y + 30 * u), {
          at: s.after(140),
          enter: "mask",
        });
        if (role)
          drawLayout(s, place(role, safe.x + pad * 0.4, y + nameHeight + 20 * u), {
            at: s.after(260),
            enter: "fade",
          });
      });
      return;
    }
    const box = { x: safe.x, y: y + height * (1 - p), w: width + 14 * u, h: height * p };
    reveal(box, () => {
      fillBox(ctx, { ...box, y, h: height }, colors.bg);
      fillBox(ctx, { x: box.x, y, w: 14 * u, h: height * later }, colors.accent);
      drawLayout(s, place(name, safe.x + 14 * u + pad, y + 30 * u), {
        at: s.after(150),
        enter: "mask",
      });
      if (role)
        drawLayout(s, place(role, safe.x + 14 * u + pad, y + nameHeight + 20 * u), {
          at: s.after(280),
          enter: "fade",
        });
    });
  },
});
