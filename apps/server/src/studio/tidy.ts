import { plain } from "./facts.ts";
import { figuresIn, overlap } from "./numbers.ts";

type Content = Record<string, unknown>;
interface Item {
  label?: unknown;
  value?: unknown;
}

const ABOUT = "(?:(?:about|around|nearly|almost|roughly|approximately)\\s*)?";
/** "Paid in: about $", with what stands before the figure. */
const NAMED = new RegExp(`^(.*[^\\s:,(])\\s*[:,(]\\s*${ABOUT}\\p{Sc}?\\s*$`, "iu");
const FIRST = new RegExp(`^${ABOUT}\\p{Sc}\\s*$`, "iu");

/**
 * "Paid in: $12,000" is "Paid in" beside a value of 12000: the figure is drawn from the value. Only a
 * figure that stands apart from the words goes. "Under 2%" and "Cats: 15 hours" say more than the value.
 */
export function labelWithoutValue(label: string, value: number, language: string): string {
  const own = figuresIn(label, language).find(
    (f) => overlap(f.values, [value]) && (f.units.length > 0 || value >= 1000),
  );
  // "40 years: about" is what is left when a model took the figure out itself.
  const at = own ? label.indexOf(own.text) : label.length;
  if (at < 0) return label;
  const before = label.slice(0, at);
  const after = label.slice(at + (own?.text.length ?? 0));
  if (/^\s*[\p{Sc}%]?\s*\)?$/u.test(after)) return before.match(NAMED)?.[1] ?? label;
  const rest = FIRST.test(before) && after.match(/^\s+of\s+(.+)$/)?.[1];
  return rest ? rest[0]!.toUpperCase() + rest.slice(1) : label;
}

/** Hours with minutes, and minutes with seconds, after the first of the two figures. */
const TIMES = [
  {
    all: /^\s*(?:hours?|hrs?|h)\b[\s,]*(?:and\s+)?(\d{1,2})\s*(?:minutes?|mins?)\b[\s:,]*(.+)$/i,
    units: ["h", "min"],
  },
  {
    all: /^\s*(?:minutes?|mins?)\b[\s,]*(?:and\s+)?(\d{1,2})\s*(?:seconds?|secs?|s)\b[\s:,]*(.+)$/i,
    units: ["min", "s"],
  },
];

/** "12 hours 25" above "minutes to the next tide" is one time: "12 h 25 min" above "to the next tide". */
function wholeTime(content: Content): Content {
  const { value, from, suffix = "", label } = content;
  // It counts up, and "3 h 25 min" is a time that nobody said.
  if (from !== undefined) return content;
  if (typeof value !== "number" || typeof suffix !== "string" || typeof label !== "string")
    return content;
  for (const { all, units } of TIMES) {
    const [, second, rest] = `${suffix} ${label}`.match(all) ?? [];
    if (rest) return { ...content, suffix: ` ${units[0]} ${second} ${units[1]}`, label: rest };
  }
  return content;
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
          label: labelWithoutValue(item.label, item.value, language),
        };
      }),
    ];
  });
  return inCastOrder(wholeTime(Object.fromEntries(entries)), cast);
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
