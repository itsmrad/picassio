import { z } from "zod";
import { random } from "../src/ease.ts";
import { TEMPLATES } from "../src/index.ts";

// biome-ignore lint/suspicious/noExplicitAny: JSON Schema is read loosely here.
type Schema = Record<string, any>;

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
  const make = (schema: Schema): unknown => {
    if (schema.const !== undefined) return schema.const;
    if (schema.enum) return pick(schema.enum);
    if (schema.anyOf) return make(pick(schema.anyOf as Schema[]));
    if (schema.type === "object") {
      const entries = Object.entries(schema.properties ?? {}) as [string, Schema][];
      return Object.fromEntries(
        entries
          .filter(([name]) => schema.required?.includes(name) || next() < 0.6)
          .map(([name, field]) => [name, make(field)]),
      );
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
    if (schema.type === "string") return schema.pattern ? "#3366cc" : text(schema.maxLength ?? 20);
    const low = Math.max(schema.minimum ?? -1e6, -1e6);
    const high = Math.min(schema.maximum ?? 1e6, 1e6);
    const value = pick([low, high, 0, 1, low + next() * (high - low)]);
    const bounded = Math.max(low, Math.min(high, value));
    return schema.type === "integer" ? Math.round(bounded) : bounded;
  };
  const content = make(z.toJSONSchema(TEMPLATES[id]!.content, { io: "input" }) as Schema) as Record<
    string,
    unknown
  >;
  // Random letters are no picture.
  if (id === "drawing") content.scene = (TEMPLATES.drawing!.example as { scene: string }).scene;
  return content;
}
