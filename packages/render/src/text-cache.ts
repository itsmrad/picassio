const caches: Array<{ clear(): void }> = [];

/** Forgets every measured text. Needed after fonts load, because the same text then has new widths. */
export function clearTextCaches() {
  for (const cache of caches) cache.clear();
}

/** Keeps the most recently used values, up to `limit` in total. Without `sizeOf`, each counts as 1. */
export function textCache<T>(
  limit: number,
  sizeOf: (value: T) => number = () => 1,
): (key: string, make: () => T) => T {
  const values = new Map<string, T>();
  let total = 0;
  const clear = () => {
    values.clear();
    total = 0;
  };
  caches.push({ clear });
  return (key, make) => {
    let value = values.get(key);
    if (value === undefined) {
      value = make();
      total += sizeOf(value);
      for (const [oldKey, old] of values) {
        if (total <= limit) break;
        values.delete(oldKey);
        total -= sizeOf(old);
      }
    } else {
      values.delete(key);
    }
    values.set(key, value);
    return value;
  };
}
