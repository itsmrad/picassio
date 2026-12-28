import { z } from "zod";
import { random } from "../src/ease.ts";
import { TEMPLATES } from "../src/index.ts";

// biome-ignore lint/suspicious/noExplicitAny: JSON Schema is read loosely here.
type Schema = Record<string, any>;

interface Naming {
  piece?: string;
  hide?: string[];
  show?: string[];
}
type Drawn = Naming & { pieces: { name?: string }[]; acts?: Naming[] };

const WORDS =
  "river of light a the quiet engineering incomprehensibilities 42% Zürich, ज़िंदगी नमस्ते café — 東京 yes! (almost) *bold move* extraordinarily".split(
    " ",
  );

/** Random content that a template's schema allows, from very short to the longest text it takes. */
export function anyContent(id: string, seed: number): Record<string, unknown> {
  const next = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const text = (max: number) => {
    const length = Math.max(1, Math.round(max * pick([0.1, 0.5, 1, 1])));
    if (next() < 0.1) return "W".repeat(length);
    let value = "";
    while (value.length < length) value += `${pick(WORDS)} `;
    return value.slice(0, length).trim() || "a";
  };
  /** Gives a drawn thing only names of pieces that it has, which chance would hardly find. */
  const meantPieces = (thing: Drawn): Drawn => {
    const names = thing.pieces.flatMap(({ name }) => name ?? []);
    const known = ({ piece, hide, show, ...rest }: Naming) => ({
      ...rest,
      ...(piece && names.length && { piece: pick(names) }),
      ...(hide && { hide: hide.flatMap(() => (names.length ? pick(names) : [])) }),
      ...(show && { show: show.flatMap(() => (names.length ? pick(names) : [])) }),
    });
    return { ...thing, ...known(thing), ...(thing.acts && { acts: thing.acts.map(known) }) };
  };
  const make = (schema: Schema): unknown => {
    if (schema.const !== undefined) return schema.const;
    if (schema.enum) return pick(schema.enum);
    if (schema.anyOf) return make(pick(schema.anyOf as Schema[]));
    if (schema.type === "object") {
      const entries = Object.entries(schema.properties ?? {}) as [string, Schema][];
      const made: Record<string, unknown> = Object.fromEntries(
        entries
          .filter(([name]) => schema.required?.includes(name) || next() < 0.6)
          .map(([name, field]) => [name, make(field)]),
      );
      // A word on a drawn thing needs the box that it fills.
      if (schema.properties?.oval && made.text && !made.box) delete made.text;
      return made.pieces ? meantPieces(made as unknown as Drawn) : made;
    }
    if (schema.type === "array") {
      const low = schema.minItems ?? 0;
      const count = pick([
        low,
        schema.maxItems,
        low + Math.floor(next() * (schema.maxItems - low + 1)),
      ]);
      return Array.from({ length: count }, () => make(schema.items));
    }
    if (schema.type === "boolean") return next() < 0.5;
    if (schema.type === "string") {
      if (schema.pattern?.includes("[Mm]")) return "M0 0 C40 0 80 40 80 80 l-40 20 Z";
      return schema.pattern ? "#3366cc" : text(schema.maxLength ?? 20);
    }
    const low = Math.max(schema.minimum ?? -1e6, -1e6);
    const high = Math.min(schema.maximum ?? 1e6, 1e6);
    const value = pick([low, high, 0, 1, low + next() * (high - low)]);
    const bounded = Math.max(low, Math.min(high, value));
    return schema.type === "integer" ? Math.round(bounded) : bounded;
  };
  return make(z.toJSONSchema(TEMPLATES[id]!.content, { io: "input" }) as Schema) as Record<
    string,
    unknown
  >;
}
