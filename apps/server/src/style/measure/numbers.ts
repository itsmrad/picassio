/** Small pieces of arithmetic the analyser uses everywhere. */

export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const round = (x: number, digits = 3) => Number(x.toFixed(digits));
export const sum = (list: ArrayLike<number>) => {
  let total = 0;
  for (let i = 0; i < list.length; i++) total += list[i]!;
  return total;
};
export const mean = (list: ArrayLike<number>) => (list.length ? sum(list) / list.length : 0);

/** The value below which a fraction `q` of the list lies. 0 for an empty list. */
export function quantile(list: ArrayLike<number>, q: number): number {
  if (!list.length) return 0;
  const sorted = Float64Array.from(list).sort();
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.min(sorted.length - 1, low + 1);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (at - low);
}
export const median = (list: ArrayLike<number>) => quantile(list, 0.5);

/** The most frequent item, and the part of the list that agrees with it. */
export function mostCommon<T>(list: readonly T[]): { value: T; share: number } | null {
  const counts = new Map<T, number>();
  for (const item of list) counts.set(item, (counts.get(item) ?? 0) + 1);
  let best: T | undefined;
  for (const [item, n] of counts) if (best === undefined || n > counts.get(best)!) best = item;
  return best === undefined ? null : { value: best, share: counts.get(best)! / list.length };
}
