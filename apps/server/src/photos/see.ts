import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Asset } from "../assets/service.ts";
import { TO_JPEG } from "../media/ffmpeg.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { headOf, type Photo } from "./plan.ts";

interface Place {
  ownerId: string;
  projectId?: string;
}

/** Large enough to see who smiles, small enough that forty of them cost little to look at. */
const SMALL = 512;
/** Faces of people far away are found in this. */
export const TO_SEARCH = 1280;
const TAKEN = "ExifIFD/DateTimeOriginal";
const PLACE = ["LatitudeRef", "Latitude", "LongitudeRef", "Longitude"].map(
  (k) => `GPSInfo/GPS${k}`,
);
/** How many files are read at once. */
const AT_ONCE = 3;

export interface SmallPhoto {
  jpeg: Buffer;
  /** By the camera's clock, as "2026-04-18 11:05". Messengers remove it. */
  taken?: string;
  /** Where the camera was, as "7.82 N, 98.30 E": the town, and not the house. */
  at?: string;
}

/** A small copy of each photo, and when it was taken. */
export async function smallPhotos(
  services: Services,
  photos: Asset[],
  place: Place,
  signal: AbortSignal,
  size = SMALL,
): Promise<SmallPhoto[]> {
  const { assets, ffmpeg, storage } = services;
  const work = await newWork(services, "photos", place);
  const print = [TAKEN, ...PLACE].map((key) => `metadata=print:key=${key}`).join(",");
  try {
    return await severalAtOnce(photos, async (photo, i) => {
      const path = join(work, String(i));
      await storage.getFile(assets.fileKey(photo, "original"), path, signal);
      const filter = `${print},scale=${size}:${size}:force_original_aspect_ratio=decrease,${TO_JPEG}`;
      const jpeg = ["-frames:v", "1", "-c:v", "mjpeg", "-q:v", "5", "-f", "image2pipe", "pipe:1"];
      const { stdout, log } = await ffmpeg.run(["-i", path, "-vf", filter, ...jpeg], { signal });
      const [, year, month, day, time] =
        log.match(/DateTimeOriginal=\s*(\d{4}):(\d\d):(\d\d) (\d\d:\d\d)/) ?? [];
      const at = placeIn(log);
      return {
        jpeg: stdout,
        ...(year && { taken: `${year}-${month}-${day} ${time}` }),
        ...(at && { at }),
      };
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function placeIn(log: string): string | undefined {
  const parts = ["Latitude", "Longitude"].map((name) => {
    const side = log.match(new RegExp(`GPS${name}Ref=\\s*([NSEW])`))?.[1];
    const numbers = log.match(new RegExp(`GPS${name}=([\\d:, ]+)`))?.[1]?.split(",") ?? [];
    const [degrees, minutes, seconds] = numbers.map((n) => {
      const [top, bottom] = n.trim().split(":").map(Number);
      return top! / bottom!;
    });
    const value = degrees! + (minutes || 0) / 60 + (seconds || 0) / 3600;
    return side && Number.isFinite(value) ? `${value.toFixed(2)} ${side}` : "";
  });
  return parts.every(Boolean) ? parts.join(", ") : undefined;
}

/** Where heads and things are in each photo. */
export const findSubjects = (
  { smartThread }: Services,
  photos: Asset[],
  small: SmallPhoto[],
  signal: AbortSignal,
): Promise<Photo[]> =>
  severalAtOnce(photos, async (photo, i) => {
    const { faces, things } = await smartThread.run("seePhoto", small[i]!.jpeg, signal);
    const tallest = Math.max(0, ...faces.map((face) => face.h));
    return {
      width: photo.width ?? 1,
      height: photo.height ?? 1,
      // Someone far behind the others belongs to the place.
      heads: faces.filter((face) => face.h > tallest * 0.35).map(headOf),
      things: things.sort((a, b) => b.w * b.h - a.w * a.h),
    };
  });

async function severalAtOnce<T, R>(
  items: T[],
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const go = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, go));
  return results;
}
