import { parseGraphic, TEMPLATES } from "@picassio/graphics";
import { z } from "zod";
import { labelOf } from "../lib/format.ts";

export type Content = Record<string, unknown>;

/** The parts of JSON Schema that templates use. Forms and starting content are made from it. */
export interface Shape {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
  enum?: string[];
  const?: unknown;
  anyOf?: Shape[];
  properties?: Record<string, Shape>;
  required?: string[];
  items?: Shape;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  pattern?: string;
  description?: string;
}

const shapes = new Map<string, Shape>();

/** What a template's content looks like. */
export function shapeOf(template: string): Shape {
  let shape = shapes.get(template);
  if (!shape) {
    shape = z.toJSONSchema(TEMPLATES[template]!.content, { io: "input" }) as Shape;
    shapes.set(template, shape);
  }
  return shape;
}

/** A choice as people read it. One that is a name already, such as a country, stays as it is. */
export const choiceLabel = (value: string) => (/^[A-Z]/.test(value) ? value : labelOf(value));

/** Fields whose own names say too little. The name alone, or after the template it is meant for. */
const FIELD_NAMES: Record<string, string> = {
  at: "Pin",
  by: "Who says it",
  x: "From the left (0 to 1)",
  y: "From the top (0 to 1)",
  of: "Out of",
  "fill.of": "Filled with",
  "drawing.on": "Follows the thing with this id",
  "drawing.x": "Across",
  "drawing.y": "Down",
  "code.from": "First line",
  "code.to": "Last line",
  "trend.x": "Label",
  "trend.y": "Value",
  "trend.y2": "Second value",
  "trend.name": "Line name",
  "trend.name2": "Second line name",
};

/** What the form calls a field of a template. */
export const fieldLabel = (template: string, name: string): string =>
  FIELD_NAMES[`${template}.${name}`] ?? FIELD_NAMES[name] ?? labelOf(name);

/** The people of a dialogue as its form names them, in order. Empty for other graphics. */
export function peopleIn(content: Content): string[] {
  if (!Array.isArray(content.people)) return [];
  const names = (content.people as { look: string; name?: string }[]).map(
    ({ look, name }) => name?.trim() || choiceLabel(look),
  );
  return names.map((name, i) =>
    names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} (${i + 1})`,
  );
}

/** Whether a graphic is still complete without one of its values. */
export const canLeaveOut = (graphic: Content, path: string): boolean =>
  parseGraphic(withContent(graphic, setAt(graphic.content as Content, path, undefined))).ok;

/** The least a shape asks for, named after its fields. */
export function fillIn(shape: Shape, name = "text"): unknown {
  if (shape.const !== undefined) return shape.const;
  if (shape.enum) return shape.enum[0];
  if (shape.anyOf) return fillIn(shape.anyOf[0]!, name);
  switch (shape.type) {
    case "object":
      return Object.fromEntries(
        (shape.required ?? []).map((key) => [key, fillIn(shape.properties![key]!, key)]),
      );
    case "array":
      return Array.from({ length: shape.minItems ?? 0 }, () => fillIn(shape.items!, name));
    case "boolean":
      return false;
    case "string":
      return shape.pattern ? "#3366cc" : labelOf(name).slice(0, shape.maxLength);
    default:
      return Math.min(shape.maximum ?? 1, Math.max(shape.minimum ?? 1, 1));
  }
}

/** What a new graphic says until its words are changed. */
export const startingContent = (template: string) => TEMPLATES[template]!.example as Content;

/** Belongs over other pictures, instead of filling the frame by itself. */
export const goesOver = (template: string): boolean => TEMPLATES[template]?.ground === "none";

/** A graphic with other content. Times set for each item no longer fit when their number changes. */
export function withContent(graphic: Content, content: Content): Content {
  const items = TEMPLATES[graphic.template as string]?.items;
  const next = { ...graphic, content };
  const { beats } = graphic as { beats?: number[] };
  if (beats && items && items(content).length !== beats.length) delete (next as Content).beats;
  return next;
}

/** Text and numbers in the form that are not saved yet, by field: "content.items.0.text". */
export type Typed = Record<string, unknown>;

export function valueAt(content: Content, path: string): unknown {
  return keysOf(path).reduce<unknown>((at, key) => (at as Content | undefined)?.[key], content);
}

/** The content with one value changed, or removed when it is undefined. Rows that are gone stay gone. */
export function setAt(content: Content, path: string, value: unknown): Content {
  const next = structuredClone(content);
  const keys = keysOf(path);
  const last = keys.pop()!;
  const parent = valueAt(next, ["content", ...keys].join("."));
  if (typeof parent !== "object" || parent === null) return content;
  if (Array.isArray(parent) && Number(last) >= parent.length) return content;
  if (value === undefined) delete (parent as Content)[last];
  else (parent as Content)[last] = value;
  return next;
}
const keysOf = (path: string) => path.split(".").slice(1);

/** A list in a new order: the old places of its rows, and new rows. */
export type Order = (number | { add: unknown })[];

export const arrange = (list: unknown[], order: Order) =>
  order.flatMap((row) => (typeof row !== "number" ? [row.add] : row in list ? [list[row]] : []));

/** A row that says only what it must. A lone field is numbered: "Text 3". */
export function newRow(item: Shape, name: string, number: number): unknown {
  const row = fillIn(item, name);
  const only = onlyField(item);
  return only ? { ...(row as object), [only]: `${labelOf(only)} ${number}` } : row;
}

/** The field of a row that has just one to fill in. */
export function onlyField(item: Shape): string | null {
  const fields = Object.keys(item.properties ?? {}).filter((field) => field !== "cue");
  return fields.length === 1 ? fields[0]! : null;
}

/** Lines of a dialogue count its people, so they follow them. The first person takes over the lines of one who is gone. */
function followPeople(content: Content, order: Order): Content {
  if (!Array.isArray(content.lines)) return content;
  const lines = (content.lines as { by?: number }[]).map((line) => ({
    ...line,
    by: Math.max(0, order.indexOf(line.by ?? 0)),
  }));
  return { ...content, lines };
}

/**
 * The content with a list in a new order. Some rows need more than the form can know, as a place
 * on a map needs a pin or a country. When a new one is refused, it becomes a copy of the last row.
 */
export function withOrder(graphic: Content, path: string, order: Order): Content {
  const before = graphic.content as Content;
  const content = path === "content.people" ? followPeople(before, order) : before;
  const list = (valueAt(content, path) as unknown[] | undefined) ?? [];
  const next = setAt(content, path, arrange(list, order));
  const last = list.at(-1);
  if (typeof last !== "object" || parseGraphic(withContent(graphic, next)).ok) return next;
  const { cue: _, ...copy } = last as Content;
  const copied = order.map((row) => (typeof row === "number" ? row : { add: copy }));
  return setAt(content, path, arrange(list, copied));
}

/** What was typed goes along when its row moves, and away when its row does. */
export function followRows(typed: Typed, path: string, order: Order): Typed {
  return Object.fromEntries(
    Object.entries(typed).flatMap(([field, value]) => {
      if (!field.startsWith(`${path}.`)) return [[field, value]];
      const [row, ...rest] = field.slice(path.length + 1).split(".");
      const place = order.indexOf(Number(row));
      return place < 0 ? [] : [[[path, place, ...rest].join("."), value]];
    }),
  );
}

/** Says in plain words why a field is not accepted. */
export function sayProblem(shape: Shape, value: unknown, problem: string): string {
  const number = shape.type === "number" || shape.type === "integer";
  if (value === undefined || String(value).trim() === "") {
    return number ? "Write a number here." : "Write something here.";
  }
  const inFull = `${problem.charAt(0).toUpperCase()}${problem.slice(1)}.`;
  if (shape.type === "array") return inFull;
  if (!number) return `${labelOf(problem)}.`;
  if (shape.type === "integer" && !Number.isInteger(value)) return "Use a whole number.";
  const [least, most] = [shape.minimum, shape.maximum].map((n) =>
    Math.abs(n ?? Number.MAX_SAFE_INTEGER) < Number.MAX_SAFE_INTEGER ? n : undefined,
  );
  // Fine by itself, but not next to the other fields.
  if ((value as number) >= (least ?? -Infinity) && (value as number) <= (most ?? Infinity))
    return inFull;
  if (least !== undefined && most !== undefined) return `Use a number from ${least} to ${most}.`;
  return least !== undefined ? `Use ${least} or more.` : `Use ${most} or less.`;
}

/** "content.items.0.text: too long" becomes "Items 1, text: too long". */
export function readable(problem: string, template = ""): string {
  const [, path = "", message = problem] = /^([\w.]+): (.*)$/s.exec(problem) ?? [];
  const parts = path.split(".").filter((part) => part !== "content" && part !== "durationMs");
  const where = labelOf(
    parts
      .map((part) => (/^\d+$/.test(part) ? `${Number(part) + 1},` : fieldLabel(template, part)))
      .join(" "),
  ).replace(/,$/, "");
  const text = message
    .replaceAll("variant", "layout")
    .replace(
      /(\d+) ms, this has (\d+)/,
      (_, least, now) =>
        `${least / 1000} seconds, this has ${Math.round(now / 100) / 10}. Make the clip longer`,
    );
  return where ? `${where}: ${text}` : text.charAt(0).toUpperCase() + text.slice(1);
}
