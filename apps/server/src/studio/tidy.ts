import { plain } from "./facts.ts";
import { figuresIn, overlap } from "./numbers.ts";

type Content = Record<string, unknown>;
interface Item {
  label?: unknown;
  value?: unknown;
}

const ABOUT = "about|around|nearly|almost|over|roughly|approximately";
/** What is left hanging when the figure behind it is gone: "40 years: about". */
const HANGING = new RegExp(`(^|[\\s:,(]+)(${ABOUT})?[\\s:,(]*$`, "i");

/** "Paid in: $12,000" is "Paid in" beside a value of 12000. The figure is drawn from the value. */
export function labelWithoutValue(label: string, value: number, language: string): string {
  const own = figuresIn(label, language).find(
    (f) => overlap(f.values, [value]) && (f.units.length > 0 || value >= 1000),
  );
  const words = own ? label.replace(own.text.trim(), " ").replace(/\s+/g, " ").trim() : label;
  const left = words.replace(/^[\p{Sc}%:,\s]+(of )?|[\p{Sc}%()\s]+$/gu, "").replace(HANGING, "");
  return left.replace(/^\p{Ll}/u, (first) =>
    label.startsWith(first) ? first : first.toUpperCase(),
  );
}

/** Puts right what models often get wrong and code can mend, so that nobody is asked again. */
export function tidy(content: Content, cast: string[], language: string): Content {
  const entries = Object.entries(content).map(([field, items]) => {
    if (!Array.isArray(items)) return [field, items];
    return [
      field,
      items.map((item: Item) => {
        if (typeof item?.label !== "string" || typeof item.value !== "number") return item;
        return {
          ...item,
          label: labelWithoutValue(item.label, item.value, language) || item.label,
        };
      }),
    ];
  });
  return inCastOrder(Object.fromEntries(entries), cast);
}

interface Talk {
  people: { name?: string; look?: string }[];
  lines: { by?: number }[];
}

/** Two people stand on the same sides in every scene, whoever speaks first. */
function inCastOrder(content: Content, cast: string[]): Content {
  const { people, lines } = content as Partial<Talk>;
  if (!Array.isArray(people) || people.length !== 2 || !Array.isArray(lines)) return content;
  const [first, second] = people.map(({ name = "", look = "" }) =>
    cast.findIndex((one) => {
      const words = plain(`${name} ${look}`).split(" ");
      return words.includes(plain(one).split(" ")[0]!);
    }),
  );
  if (first! < 0 || second! < 0 || first! <= second!) return content;
  return {
    ...content,
    people: people.toReversed(),
    lines: lines.map((line) => ({ ...line, by: line.by ? 0 : 1 })),
  };
}
