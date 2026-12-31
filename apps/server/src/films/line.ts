import { availableParallelism, totalmem } from "node:os";
import { AppError } from "../errors.ts";

/** What one container may take at most. */
export const [MOST_CORES, MOST_GB] = [3, 6];
/** Shots that are filmed at once. A person goes on editing meanwhile. */
export const AT_ONCE = Math.max(
  1,
  Math.min(
    4,
    Math.floor(availableParallelism() / (MOST_CORES + 1)),
    Math.floor(totalmem() / 1024 ** 3 / MOST_GB) - 1,
  ),
);

export interface Waiting {
  /** Ends the work, also while it waits. */
  signal?: AbortSignal;
  /** Ends only the waiting. */
  patience?: AbortSignal;
  /** Called when there is no place at once. */
  waits?: () => unknown;
}
export const WAITS = "Waiting for other films to be done here";
export class NoPlace extends AppError {
  constructor() {
    super(503, "busy", "This computer is busy with other films. Call this again to go on waiting.");
  }
}
const NEVER = new AbortController().signal;

/** At most `places` work at the same moment, and whoever came first goes first. */
export class Line {
  private free: number;
  private readonly waiting = new Set<() => void>();

  constructor(places: number) {
    this.free = places;
  }

  async in<T>(work: () => Promise<T>, { signal = NEVER, patience = NEVER, waits }: Waiting = {}) {
    signal.throwIfAborted();
    if (this.free) this.free--;
    else {
      waits?.();
      await this.turn(AbortSignal.any([signal, patience])).catch((error) => {
        signal.throwIfAborted();
        throw patience.aborted ? new NoPlace() : error;
      });
    }
    try {
      return await work();
    } finally {
      const [next] = this.waiting;
      if (next) next();
      else this.free++;
    }
  }

  /** Whoever stops waiting leaves the line, and nobody else loses a place by that. */
  private turn = (signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const go = () => {
        this.waiting.delete(go);
        signal.removeEventListener("abort", leave);
        resolve();
      };
      const leave = () => {
        this.waiting.delete(go);
        reject(signal.reason);
      };
      signal.addEventListener("abort", leave, { once: true });
      this.waiting.add(go);
    });
}

/** All containers of this server: films, and one place more, so that a look does not wait for them. */
export const containers = new Line(AT_ONCE + 1);

const lines = new Map<string, Line>();
/**
 * For what may only happen one after the other, such as the looks of one person.
 * shortcut: within this process, until films are made by several servers. Then lock in the database.
 */
export const oneAtATime = (what: string) => {
  const line = lines.get(what) ?? new Line(1);
  lines.set(what, line);
  return line;
};
