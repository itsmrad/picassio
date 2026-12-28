/**
 * Time in a page that is filmed stands still until the camera asks for the next frame. Everything that
 * tells time or waits for it follows: dates, timers, animation frames, CSS animations, and chance.
 * So the same frame is the same picture each time, however slow the machine is.
 *
 * It runs before anything else in the page.
 */

/** Whatever moves by itself takes steps of this length, also over time that is not filmed. */
const STEP_MS = 1000 / 60;
const START = Date.UTC(2026, 0, 1);

export interface Clock {
  now(): number;
  /** Lets time pass until then, step by step. */
  to(ms: number): Promise<void>;
  /** Called for each step with its length in seconds. */
  each(work: (seconds: number, at: number) => void): () => void;
  /** Resolves when the browser has really drawn. */
  drawn(): Promise<void>;
}

export function takeTime(seed = 1): Clock {
  const RealDate = Date;
  const realFrame = requestAnimationFrame.bind(globalThis);
  let now = 0;

  class FilmDate extends RealDate {
    constructor(...given: unknown[]) {
      if (given.length) super(...(given as [number]));
      else super(START + now);
    }
    static override now() {
      return START + now;
    }
  }
  const set = (on: object, name: string, value: unknown) =>
    Object.defineProperty(on, name, { value, configurable: true, writable: true });
  set(globalThis, "Date", FilmDate);
  set(performance, "now", () => now);

  let state = seed >>> 0;
  set(Math, "random", () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  });

  let last = 0;
  type Work = (...given: unknown[]) => void;
  const timers = new Map<number, { at: number; every?: number; work: Work; given: unknown[] }>();
  const later =
    (repeats: boolean) =>
    (work: Work, wait?: number, ...given: unknown[]) => {
      const ms = Math.max(repeats ? 1 : 0, Number(wait) || 0);
      timers.set(++last, { at: now + ms, every: repeats ? ms : undefined, work, given });
      return last;
    };
  const forget = (id: number) => void timers.delete(id);
  set(globalThis, "setTimeout", later(false));
  set(globalThis, "setInterval", later(true));
  set(globalThis, "clearTimeout", forget);
  set(globalThis, "clearInterval", forget);

  let frames = new Map<number, FrameRequestCallback>();
  set(globalThis, "requestAnimationFrame", (work: FrameRequestCallback) => {
    frames.set(++last, work);
    return last;
  });
  set(globalThis, "cancelAnimationFrame", (id: number) => void frames.delete(id));

  const each = new Set<(seconds: number, at: number) => void>();
  /** When each CSS animation was seen first. It plays from there. */
  const begun = new WeakMap<Animation, number>();
  const animate = () => {
    for (const one of document.getAnimations()) {
      const from = begun.get(one) ?? now;
      begun.set(one, from);
      one.pause();
      one.currentTime = now - from;
    }
  };
  const fireTimers = () => {
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.at <= now);
      if (!due.length) return;
      due.sort(([, a], [, b]) => a.at - b.at);
      for (const [id, timer] of due) {
        if (!timers.has(id)) continue;
        if (timer.every) timer.at = Math.max(timer.at + timer.every, now + 0.001);
        else timers.delete(id);
        if (typeof timer.work === "function") timer.work(...timer.given);
      }
    }
  };

  return {
    now: () => now,
    each(work) {
      each.add(work);
      return () => each.delete(work);
    },
    async to(ms) {
      animate();
      while (now < ms - 0.001) {
        const before = now;
        now = Math.min(ms, now + STEP_MS);
        fireTimers();
        const due = frames;
        frames = new Map();
        for (const work of due.values()) work(now);
        for (const work of each) work((now - before) / 1000, now / 1000);
        animate();
        // What waits for a promise gets its turn, as it would between two frames.
        await null;
      }
    },
    drawn: () => new Promise((done) => realFrame(() => done())),
  };
}
