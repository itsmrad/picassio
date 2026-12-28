import { useState } from "react";

/** What is remembered now, perhaps by another tab. */
export function readKept<T extends string>(key: string, first: T): T {
  try {
    return (localStorage.getItem(key) as T) ?? first;
  } catch {
    return first;
  }
}

/** Remembered on this device. Works without storage, for example in a private window. */
export function useKept<T extends string>(key: string, first: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => readKept(key, first));
  return [
    value,
    (next) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {}
    },
  ];
}
