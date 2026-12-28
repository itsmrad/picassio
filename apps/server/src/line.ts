/**
 * One at a time, first come, first served. Each one that waits hears how many are before it.
 * shortcut: one line for each process, so several workers on one machine do several things at
 * once. Lock a row in the database if anyone runs them so.
 */
export function line() {
  const waiting: (() => void)[] = [];
  return async <T>(signal: AbortSignal, say: (before: number) => void, work: () => Promise<T>) => {
    signal.throwIfAborted();
    const turn = Promise.withResolvers<void>();
    const moved = () => {
      const before = waiting.indexOf(moved);
      if (before) say(before);
      else turn.resolve();
    };
    const leave = () => turn.reject(signal.reason);
    signal.addEventListener("abort", leave, { once: true });
    waiting.push(moved);
    moved();
    try {
      await turn.promise;
      return await work();
    } finally {
      signal.removeEventListener("abort", leave);
      const [place, wasFirst] = [waiting.indexOf(moved), waiting[0] === moved];
      waiting.splice(place, 1);
      for (const behind of wasFirst ? waiting : waiting.slice(place)) behind();
    }
  };
}
