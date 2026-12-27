import { z } from "zod";
import { AppError } from "../errors.ts";

/** Times in tools are seconds, because that is how people and models say them. */
export const Time = z
  .union([z.number().min(0), z.string().max(20)])
  .describe('Seconds (12.5), "1:02.5", "end", or "end-5" for 5 seconds before the end');
export type Time = z.infer<typeof Time>;

/** `endMs` is what "end" means. */
export function toMs(time: Time, endMs: number): number {
  if (typeof time === "number") return Math.round(time * 1000);
  const fromEnd = /^end(?:\s*-\s*(\d+(?:\.\d+)?)s?)?$/i.exec(time.trim());
  if (fromEnd) return Math.max(0, endMs - Math.round(Number(fromEnd[1] ?? 0) * 1000));
  const match = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d+)?)s?$/.exec(time.trim());
  if (!match) {
    throw new AppError(422, "bad_time", `"${time}" is not a time. Use seconds, or "1:02.5".`);
  }
  const [, hours = "0", minutes = "0", seconds] = match;
  return Math.round((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000);
}

/** 12340 gives "12.34". */
export const sec = (ms: number) => String(Math.round(ms / 10) / 100);
/** 63500 gives "1:03.5", for people. */
export const clock = (ms: number) => {
  const tenths = Math.round(ms / 100);
  const seconds = Math.floor(tenths / 10) % 60;
  const part = tenths % 10 ? `.${tenths % 10}` : "";
  return `${Math.floor(tenths / 600)}:${String(seconds).padStart(2, "0")}${part}`;
};
export const span = (fromMs: number, toMs: number) => `${sec(fromMs)}-${sec(toMs)}`;
