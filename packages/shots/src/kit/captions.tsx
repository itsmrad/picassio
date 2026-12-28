import { spring } from "./motion.ts";
import { useShot } from "./shot.tsx";

const MOST = 3;

/** The words as they are said, two or three at a time, and the one that is said now in colour. */
export function Captions() {
  const { t, words, width, height } = useShot();
  const groups: (typeof words)[] = [];
  for (const word of words) {
    const last = groups.at(-1);
    const ends = /[.,?!]$/.test(last?.at(-1)?.text ?? "");
    if (last && last.length < MOST && !ends) last.push(word);
    else groups.push([word]);
  }
  const i = groups.findLastIndex((group) => group[0]!.from <= t + 0.04);
  const group = groups[i];
  if (!group || t > group.at(-1)!.to + 0.35) return null;
  const size = Math.min(width, height) * 0.082;
  return (
    <div
      style={{
        ...{ position: "absolute", left: "6%", right: "14%", top: "70%", textAlign: "center" },
        ...{ font: `800 ${size}px/1.12 Montserrat`, color: "#fff", paintOrder: "stroke" },
        WebkitTextStroke: `${size * 0.16}px #04111d`,
        transform: `scale(${0.9 + 0.1 * spring(t, group[0]!.from, 0.25)})`,
      }}
    >
      {group.map((word) => (
        <span key={word.from} style={{ color: t >= word.from - 0.04 ? "#ffd84a" : "#fff" }}>
          {word.text}{" "}
        </span>
      ))}
    </div>
  );
}
