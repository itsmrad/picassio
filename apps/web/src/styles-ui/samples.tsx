import { useEffect, useState } from "react";
import { cx } from "../ui/cx.ts";
import { nameOf, rhythm, sharesOf, type Values } from "./fields.ts";

const FACES: Record<string, string> = {
  rounded: "ui-rounded, 'Arial Rounded MT Bold', var(--font-sans)",
  condensed: "'Arial Narrow', 'Roboto Condensed', 'Liberation Sans Narrow', sans-serif",
  serif: "Georgia, 'Liberation Serif', serif",
  handwritten: "'Segoe Print', 'Bradley Hand', cursive",
  display: "Impact, 'Arial Black', sans-serif",
  mono: "ui-monospace, 'Liberation Mono', monospace",
};
const WORDS = "This is how every word of your captions will look on the screen".split(" ");
/** Letters are measured by their capitals, which are about this part of the font size. */
const CAPITAL = 0.7;

/** Width and height of the picture, such as 9 and 16. */
export function shapeOf(values: Values): [number, number] {
  const [w = 16, h = 9] = String(values["format.aspect"] ?? "16:9")
    .split(":")
    .map(Number);
  return w > 0 && h > 0 ? [w, h] : [1, 1];
}

/** Captions drawn as the style says: place, size, colours, words at a time, and the spoken word. */
export function CaptionSample({ values, height = 260 }: { values: Values; height?: number }) {
  const shown = Math.round(Number(values["captions.wordsPerCue"] ?? 5));
  const [spoken, setSpoken] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setSpoken((n) => (n + 1) % WORDS.length), 450);
    return () => clearInterval(timer);
  }, []);
  const [w, h] = shapeOf(values);
  const first = Math.floor(spoken / shown) * shown;
  const outline = values["captions.outline"] as string | null | undefined;
  // In parts of the picture's height, because a narrow screen makes the picture smaller.
  const size = `${(Number(values["captions.size"] ?? 0.03) / CAPITAL) * 100}cqh`;
  const highlight = values["captions.highlight"];
  const mark = String(values["captions.highlightColor"] ?? values["captions.color"] ?? "#ffffff");
  return (
    <div
      role="img"
      aria-label="Captions in this style"
      className="relative max-w-full shrink-0 overflow-hidden rounded-clip bg-[#4a4d50]"
      style={{ width: (height * w) / h, aspectRatio: `${w} / ${h}`, containerType: "size" }}
    >
      {values["captions.on"] === false ? (
        <p className="grid h-full place-items-center p-2 text-center text-[#ededed] text-sm">
          No captions
        </p>
      ) : (
        <p
          className="absolute inset-x-[5%] -translate-y-1/2 text-center font-bold leading-tight"
          style={{
            top: `${Number(values["captions.y"] ?? 0.85) * 100}%`,
            fontSize: size,
            fontFamily: FACES[String(values["text.face"])],
            color: String(values["captions.color"] ?? "#ffffff"),
            textTransform: values["captions.uppercase"] ? "uppercase" : undefined,
            ...(outline && {
              WebkitTextStroke: `max(1px, 0.14em) ${outline}`,
              paintOrder: "stroke fill",
            }),
          }}
        >
          <span
            className="box-decoration-clone px-[0.3em] py-[0.1em]"
            style={{ background: (values["captions.box"] as string | null) ?? undefined }}
          >
            {WORDS.slice(first, first + shown).map((word, i) => {
              const now = first + i === spoken;
              const said = now || (highlight === "karaoke" && first + i < spoken);
              return (
                <span key={word}>
                  <span
                    className={cx("inline-block", now && highlight === "pop" && "scale-115")}
                    style={{
                      ...(said &&
                        ["color", "karaoke"].includes(String(highlight)) && { color: mark }),
                      ...(now && highlight === "box" && { background: mark }),
                    }}
                  >
                    {word}
                  </span>{" "}
                </span>
              );
            })}
          </span>
        </p>
      )}
    </div>
  );
}

/** One block for each shot, as wide as the shot is long. Dense means fast. */
export function CutStrip({ shots, label }: { shots: number[]; label: string }) {
  return (
    <div
      role="img"
      aria-label={label}
      className="flex h-6 w-full gap-px overflow-hidden rounded-clip"
    >
      {shots.map((ms, i) => (
        <span
          key={i}
          className={cx("min-w-px", i % 2 ? "bg-line-control" : "bg-text-2")}
          style={{ flex: `${ms} 1 0` }}
        />
      ))}
    </div>
  );
}
export const styleStrip = (values: Values) => rhythm(values);

/** How often each kind appears, as one bar with its words. */
export function MixBar({ value }: { value: unknown }) {
  const shares = sharesOf(value);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div aria-hidden className="flex h-1.5 gap-px overflow-hidden rounded-full">
        {shares.map(([name, share], i) => (
          <span
            key={name}
            className="bg-text-1"
            style={{ flex: share, opacity: Math.max(0.25, 1 - i * 0.3) }}
          />
        ))}
      </div>
      <span className="text-sm text-text-2">
        {shares.map(([name, share]) => `${nameOf(name)} ${Math.round(share * 100)}%`).join(", ")}
      </span>
    </div>
  );
}
