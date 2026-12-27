const caches: Array<{ clear(): void }> = [];

/** Forgets every measured text. Needed after fonts load, because the same text then has new widths. */
export function clearTextCaches() {
  for (const cache of caches) cache.clear();
}

/** Keeps the most recently used values. */
export function textCache<T>(limit: number): (key: string, make: () => T) => T {
  const values = new Map<string, T>();
  caches.push(values);
  return (key, make) => {
    let value = values.get(key);
    if (value === undefined) {
      value = make();
      if (values.size >= limit) values.delete(values.keys().next().value!);
    } else {
      values.delete(key);
    }
    values.set(key, value);
    return value;
  };
}
