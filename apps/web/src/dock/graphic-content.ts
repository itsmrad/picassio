import type { ProjectDoc } from "@picassio/core";
import { type GraphicSpec, TEMPLATES, THEMES } from "@picassio/graphics";
import { z } from "zod";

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

/** "endFrame" becomes "End frame". */
export const labelOf = (name: string) => {
  const spaced = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/** The least a template accepts, named after its fields. */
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
export function goesOver(template: string): boolean {
  const { ground } = (TEMPLATES[template] ?? {}) as { ground?: string };
  // shortcut: named here until templates carry their own ground, which feat/graphics is adding.
  return (ground ?? (template === "lowerThird" ? "none" : "base")) === "none";
}

/** The look of the graphics already in the project, so that new ones match. */
export function themeOf(doc: ProjectDoc): GraphicSpec["theme"] {
  const graphics = doc.tracks.flatMap((t) => t.clips.filter((c) => c.type === "graphic"));
  const theme = graphics.at(-1)?.graphic.theme as GraphicSpec["theme"] | undefined;
  return theme ?? Object.keys(THEMES)[0]!;
}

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
  if (!number) return `${labelOf(problem)}.`;
  if (shape.type === "integer" && !Number.isInteger(value)) return "Use a whole number.";
  const [least, most] = [shape.minimum, shape.maximum].map((n) =>
    Math.abs(n ?? Number.MAX_SAFE_INTEGER) < Number.MAX_SAFE_INTEGER ? n : undefined,
  );
  if (least !== undefined && most !== undefined) return `Use a number from ${least} to ${most}.`;
  return least !== undefined ? `Use ${least} or more.` : `Use ${most} or less.`;
}

/** "content.items.0.text: too long" becomes "Items 1, text: too long". */
export function readable(problem: string): string {
  const [, path = "", message = problem] = /^([\w.]+): (.*)$/s.exec(problem) ?? [];
  const parts = path.split(".").filter((part) => part !== "content" && part !== "durationMs");
  const where = labelOf(
    parts.map((part) => (/^\d+$/.test(part) ? `${Number(part) + 1},` : part)).join(" "),
  ).replace(/,$/, "");
  const text = message.replaceAll("variant", "layout");
  return where ? `${where}: ${text}` : text.charAt(0).toUpperCase() + text.slice(1);
}
