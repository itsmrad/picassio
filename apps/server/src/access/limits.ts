import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { AppError } from "../errors.ts";
import type { AppEnv } from "../routes/context.ts";
import type { Services } from "../services.ts";
import { startsWork } from "./scope.ts";
import type { Scope } from "./service.ts";
import { atYourLimit, usageLimitsOf } from "./usage-limits.ts";

/** Requests a minute. High enough for a busy editor, which reads many small media files. */
export const PER_MINUTE = { address: 6000, person: 3000, key: 600, generate: 60, export: 20 };

/**
 * Counts requests in this process. Counting in Postgres would add a write to every request.
 * shortcut: several web processes each allow this much, count in Postgres when that is too much.
 */
export class Limits {
  private readonly counts = new Map<string, { count: number; endsAt: number }>();
  private sweepAt = 0;

  /** Counts one request. Returns the seconds to wait, or 0 if it may go on. */
  take(name: string, most: number, windowMs = 60_000): number {
    const now = Date.now();
    if (now >= this.sweepAt) {
      for (const [old, { endsAt }] of this.counts) if (endsAt <= now) this.counts.delete(old);
      this.sweepAt = now + 60_000;
    }
    let window = this.counts.get(name);
    if (!window || window.endsAt <= now) {
      window = { count: 0, endsAt: now + windowMs };
      this.counts.set(name, window);
    }
    window.count++;
    return window.count > most ? Math.ceil((window.endsAt - now) / 1000) : 0;
  }

  /** Takes back one that turned out not to count. */
  giveBack(name: string) {
    const window = this.counts.get(name);
    if (window) window.count--;
  }

  forget(name: string) {
    this.counts.delete(name);
  }
}

type Work = "generate" | "export";
const isWork = (scope: Scope): scope is Work => scope === "generate" || scope === "export";

/**
 * Counts one piece of heavy or paid work of a person. Returns the seconds to wait, or 0. A server for
 * others has a limit of its own, whatever somebody chose. On one's own computer only that choice counts.
 */
export async function takeWork(
  { config, database }: Pick<Services, "config" | "database">,
  limits: Limits,
  userId: string,
  scope: Scope,
) {
  if (!isWork(scope)) return 0;
  const { perMinute } = (await usageLimitsOf(database.db, userId)).program;
  const ofServer = config.LOCAL_AGENTS ? Number.POSITIVE_INFINITY : PER_MINUTE[scope];
  const wait = limits.take(`${scope}:${userId}`, Math.min(perMinute ?? ofServer, ofServer));
  if (wait && perMinute !== null && perMinute < ofServer)
    throw atYourLimit(`${perMinute} requests a minute`);
  return wait;
}

export const tooMany = (seconds: number) =>
  new AppError(429, "too_many", `Too many requests. Try again in ${seconds} seconds.`);

function hold(c: Context, seconds: number) {
  if (!seconds) return;
  c.header("retry-after", String(seconds));
  throw tooMany(seconds);
}

/** For everyone, signed in or not. */
export const limitAddress = (limits: Limits, addressOf: (c: Context) => string) =>
  createMiddleware(async (c, next) => {
    hold(c, limits.take(`address:${network(addressOf(c))}`, PER_MINUTE.address));
    await next();
  });

/** After sign-in. Generating and exporting have a lower limit of their own. */
export const limitCaller = (services: Services, limits: Limits) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const [userId, grant] = [c.get("userId"), c.get("grant")];
    // First, so that a busy key does not use up what the person may do on the website.
    if (grant) hold(c, limits.take(`key:${grant.keyId}`, PER_MINUTE.key));
    hold(c, limits.take(`person:${userId}`, PER_MINUTE.person));
    for (const scope of await startsWork(c))
      hold(c, await takeWork(services, limits, userId, scope));
    await next();
  });

/** One home or office usually has a whole /64 of IPv6 addresses, so they count as one. */
export function network(address: string): string {
  if (!address.includes(":")) return address;
  const [left = [], right] = address.split("::").map((side) => side.split(":").filter(Boolean));
  const groups = right
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right]
    : left;
  return groups.slice(0, 4).join(":");
}
