import { z } from "zod";
import type { Stage } from "./stage.ts";

export interface GraphicTemplate<C = unknown> {
  id: string;
  title: string;
  /** One line that tells a model when to pick it. */
  useFor: string;
  /** The first one is the default. */
  variants: Record<string, string>;
  content: z.ZodType<C>;
  /** Finished content, for a preview and as a starting point. */
  example: C;
  minMs: number;
  idealMs(content: C): number;
  /** The parts that appear one by one. Each takes one of the spec's `beats`. */
  items?(content: C): { cue?: string }[];
  /** Variants that suit this content, best first. All of them when missing. */
  suits?(content: C): string[];
  /** Works well over footage, with a transparent ground. */
  overlay?: boolean;
  draw(s: Stage, content: C): void;
}

export const template = <S extends z.ZodType>(
  definition: Omit<GraphicTemplate<z.output<S>>, "content"> & { content: S },
): GraphicTemplate => definition as unknown as GraphicTemplate;

/** Text with a length limit. `*stars*` mark the words to stress and do not count. */
export const words = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .refine((value) => value.replaceAll("*", "").length <= max, {
      error: (issue) =>
        `use at most ${max} characters, this has ${String(issue.input).replaceAll("*", "").length}`,
    })
    .meta({ maxLength: max });

/** The words the narrator says when this item should appear. */
export const cue = words(60).optional();

/** The id of a photo or picture in the project. Always in a field called `image`. */
export const photoId = z.string().min(1).max(200).describe("photo id");

/** A place on a photo: 0 is left or top, 1 is right or bottom. */
export const Spot = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

/** Time to read everything in some content, at a calm pace. */
export function readingMs(content: unknown): number {
  let count = 0;
  const walk = (value: unknown, key = "") => {
    if (typeof value === "string") {
      if (!/^(cue|image|icon|source)$/.test(key)) count += value.split(/\s+/).length;
    } else if (Array.isArray(value)) for (const item of value) walk(item);
    else if (value && typeof value === "object")
      for (const [name, item] of Object.entries(value)) walk(item, name);
  };
  walk(content);
  return 1200 + count * 300;
}
