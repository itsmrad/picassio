import { and, desc, eq, sql } from "drizzle-orm";
import { filmTakes, jobs } from "../db/schema.ts";
import type { Services } from "../services.ts";
import { FPS } from "./index-page.ts";
import { AT_ONCE } from "./line.ts";
import { TAKE_JOB } from "./store.ts";

/** Seconds that one picture takes besides its drawing, and the browsers that draw a shot. */
const [PER_PICTURE, BROWSERS] = [0.2, 2];
/** Seconds for drawing one picture. More makes a person wait for many minutes. */
export const HEAVY = 1.2;
/** Below this share, the browser was only just started. */
const BEGUN = 0.1;
/** Seconds for one second of film, measured with seven whole films: to write it, look, and repair… */
const WRITING = 28;
/** …and to film it, until this person's own films say how fast this computer is. */
const FILMING = 27;
const LAST_TAKES = 20;

/** `draws` is how long one picture takes to draw. All in seconds. */
export const filmingTime = (seconds: number, draws = HEAVY) =>
  (seconds * FPS * (draws + PER_PICTURE)) / BROWSERS;

/** Several at once, but never sooner than the longest one. */
const together = (times: number[], places: number) =>
  Math.max(0, ...times, times.reduce((sum, time) => sum + time, 0) / Math.max(1, places));

export const timeToFilm = (shots: { seconds: number; draws?: number }[]) =>
  together(
    shots.map(({ seconds, draws }) => filmingTime(seconds, draws)),
    Math.min(AT_ONCE, shots.length),
  );

/** `progress` is 1 for a shot that is filmed and only has to get ready. */
interface Filming {
  seconds: number;
  draws?: number;
  progress: number;
  startedAt?: Date | null;
}

/** How long all shots still take. Those that are well under way show how fast it goes today. */
export function secondsLeft(shots: Filming[], now = Date.now()) {
  const guess = ({ seconds, draws }: Filming) => filmingTime(seconds, draws);
  const worked = ({ startedAt }: Filming) => (startedAt ? (now - startedAt.getTime()) / 1000 : 0);
  const sum = (all: Filming[], of: (shot: Filming) => number) =>
    all.reduce((total, shot) => total + of(shot), 0);
  const running = shots.filter(({ progress, startedAt }) => startedAt && progress < 1);
  const begun = running.filter(({ progress }) => progress > BEGUN);
  const pace = begun.length ? sum(begun, worked) / sum(begun, (s) => guess(s) * s.progress) : 1;
  const left = shots.map((shot) =>
    begun.includes(shot)
      ? (worked(shot) * (1 - shot.progress)) / shot.progress
      : guess(shot) * pace * (1 - shot.progress),
  );
  return together(left, running.length || Math.min(AT_ONCE, shots.length));
}

/** Minutes from the request to the film, for 30 seconds. Rounded up to 5, because it is a guess. */
export async function usualMinutes({ database }: Pick<Services, "database">, ownerId: string) {
  const recent = await database.db
    .select({
      seconds: sql<number>`(${filmTakes.made}->>'duration')::float`,
      took: sql<number>`extract(epoch from ${jobs.finishedAt} - ${jobs.startedAt})::float`,
    })
    .from(jobs)
    .innerJoin(filmTakes, eq(filmTakes.assetId, sql`${jobs.payload}->>'assetId'`))
    .where(and(eq(jobs.ownerId, ownerId), eq(jobs.type, TAKE_JOB), eq(jobs.status, "succeeded")))
    .orderBy(desc(jobs.finishedAt))
    .limit(LAST_TAKES);
  const sum = (key: "seconds" | "took") => recent.reduce((total, one) => total + one[key], 0);
  const filming = recent.length ? sum("took") / sum("seconds") : FILMING;
  return Math.ceil((30 * (WRITING + filming / AT_ONCE)) / 60 / 5) * 5;
}
