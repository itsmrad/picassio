import type { Values } from "./fields.ts";

/** Sky, far, near, skin or ground, and light. For a style that names no colours of its own. */
const PLAIN = ["#5b6f7d", "#43535f", "#26323b", "#d3ab8b", "#a9bcc8"];
const WARM = ["#e08a45", "#b04a2f", "#5f2430", "#ffd9ac", "#ffd24a"];

/** A made-up picture in the colours of a style: a drawing, one person, or a view. */
export function Scene({ values }: { values: Values }) {
  const own = (values["color.palette"] as string[] | undefined) ?? [];
  const warm = Number(values["color.warmth"] ?? 0) > 0.03;
  const colors = own.length >= PLAIN.length ? own : warm ? WARM : PLAIN;
  const [back, far, near, skin, light] = colors;
  return (
    <svg
      aria-hidden
      viewBox="0 0 160 90"
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 size-full"
    >
      <rect width="160" height="90" fill={back} />
      {values["look.kind"] === "animated" ? (
        <g
          stroke={String(values["look.lineColor"] ?? "none")}
          strokeWidth={Number(values["look.lineWeight"] ?? 0) * 200}
          strokeLinejoin="round"
        >
          <circle cx="130" cy="20" r="9" fill={light} />
          <path d="M-4 74Q40 58 84 70T164 66V94H-4Z" fill={skin} />
          <path d="M33 68V50h6v18Z" fill={far} />
          <circle cx="36" cy="40" r="14" fill={near} />
          <path d="M68 78l3-26q9-8 18 0l3 26Z" fill={near} />
          <circle cx="80" cy="34" r="15" fill={light} />
        </g>
      ) : values["frame.layout"] === "one person talking" ? (
        <>
          <path d="M14 0h34v52H14ZM116 14h30v38h-30Z" fill={far} />
          <path d="M42 94q0-32 28-35h20q28 3 28 35Z" fill={near} />
          <path d="M73 46h14v13q-7 7-14 0Z" fill={skin} />
          <ellipse cx="80" cy="33" rx="14" ry="17" fill={skin} />
          <path d="M65 33q-2-20 15-20t15 20q-4-10-15-10t-15 10Z" fill={near} />
        </>
      ) : (
        <>
          <circle cx="92" cy="30" r="10" fill={light} />
          <path d="M0 62l34-26 26 20 30-24 34 26 36-18v50H0Z" fill={far} />
          <path d="M0 74q44-20 86-6t74-4v26H0Z" fill={near} />
        </>
      )}
    </svg>
  );
}
