import { drawableText } from "@picassio/render/fonts";
import { z } from "zod";
import type { Stage } from "./stage.ts";
import type { Ground } from "./theme.ts";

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
  /** What makes this content too thin to be worth showing, in words that say what to change. */
  thin?(content: C): string[];
  /** Variants that suit this content, best first. All of them when missing. */
  suits?(content: C): string[];
  /** The ground when a spec names none. `none` belongs over footage, all others fill the frame. */
  ground?: Ground;
  /** Works well over footage, with a transparent ground. */
  overlay?: boolean;
  /** Puts its own solid block behind its words over footage. Others get a veil over the frame. */
  ownPlate?: boolean | string;
  /** Its words or its mouths follow the voice, so it needs to know when each word is said. */
  voiced?: boolean;
  /** The edition it came with. It never moved in an older way. */
  since?: number;
  draw(s: Stage, content: C): void;
}

export const template = <S extends z.ZodType>(
  definition: Omit<GraphicTemplate<z.output<S>>, "content"> & { content: S },
): GraphicTemplate => definition as unknown as GraphicTemplate;

/** Part of someone's input, short enough to repeat to a paid model. */
export const cut = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}...` : text);

/** Room for the stars around a few stressed words. */
const STARS = 20;

/** The length a viewer sees, or the whole length when most of it is stars. */
const lengthOf = (value: string) => {
  const seen = value.replaceAll("*", "").length;
  return value.length - seen > STARS ? value.length : seen;
};

/** A star between two numbers is no mark for stress. It is drawn as the times sign it stands for. */
export const timesSigns = (value: string) =>
  value.replace(/(?<=\p{N})\*(?=\p{N})|(?<=\p{N} )\*(?= \p{N})/gu, "×");

/** Text with a length limit. `*stars*` mark the words to stress and do not count. */
export const words = (max: number) =>
  z
    .string()
    .trim()
    .overwrite(timesSigns)
    .refine((value) => lengthOf(value) <= max, {
      error: (issue) => `use at most ${max} characters, this has ${lengthOf(String(issue.input))}`,
      abort: true,
      params: { mostLetters: max },
    })
    .refine((value) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(drawableText(value).replaceAll("*", "")), {
      error: "write at least one letter or number that our fonts can draw",
    })
    .meta({ maxLength: max });

const HUGE = 'use a smaller number with a word after it, such as 2.5 and suffix " trillion"';

/** A figure to show. */
export const figure = z.number().min(-1e15, HUGE).max(1e15, HUGE);

/** The words the narrator says when this item should appear. They are never drawn. */
export const cue = z.string().trim().min(1).max(60).optional();

/** The id of a photo or picture in the project. Always in a field called `image`. */
export const photoId = z.string().min(1).max(200).describe("photo id");

/** A place on a photo: 0 is left or top, 1 is right or bottom. */
export const Spot = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

/** The letter that stands for someone without a picture. */
export const initial = (name: string): string =>
  (/[\p{L}\p{N}]\p{M}*/u.exec(name)?.[0] ?? [...name.replaceAll("*", "")][0]!).toUpperCase();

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
