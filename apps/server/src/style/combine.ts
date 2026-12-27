import {
  describe,
  type Evidence,
  FIELD_KEYS,
  type FieldKey,
  type Measure,
  type Measures,
} from "./fields.ts";
import { fromHex } from "./measure/color.ts";
import { clamp, mean, median, round } from "./measure/numbers.ts";
import { colorDistance } from "./measure/text.ts";

/** Makes one style out of several examples. Sure measurements count more than guesses. */
export function combine(examples: Array<{ id: string; measures: Measures }>): Measures {
  const result: Record<string, Measure> = {};
  for (const key of FIELD_KEYS) {
    const all = examples.flatMap(({ id, measures }) => {
      const one = measures[key] as Measure | undefined;
      if (!one) return [];
      return [{ ...one, evidence: one.evidence.map((e) => ({ ...e, exampleId: id })) }];
    });
    if (all.length) result[key] = combineField(key, all, examples.length);
  }
  return result as Measures;
}

function combineField(key: FieldKey, all: Measure[], examples: number): Measure {
  const evidence = spreadEvidence(all);
  if (all.length === 1) {
    // Seen in one example of many: likely not part of the style.
    const seen = all.length / examples;
    return { ...all[0]!, confidence: round(all[0]!.confidence * (0.5 + seen / 2), 2), evidence };
  }
  const { combine: how, far = 1 } = describe(key);
  const { value, agreement } = {
    median: () => middle(all as Measure<number>[], far),
    vote: () => vote(all),
    mix: () => mix(all as Measure<Record<string, number>>[]),
    curve: () => curve(all as Measure<number[]>[]),
    palette: () => colors(all as Measure<string | string[] | null>[]),
    first: () => ({ value: surest(all).value, agreement: 0.8 }),
  }[how]();
  const sure = mean(all.map((m) => m.confidence));
  // Examples that agree make a value more certain than any one of them; disagreement does the opposite.
  const confidence = clamp(
    sure * (0.45 + 0.55 * agreement) + 0.12 * agreement * (all.length > 2 ? 1 : 0.5),
  );
  return { value, confidence: round(confidence, 2), evidence };
}

const surest = <T>(all: Measure<T>[]) =>
  all.reduce((a, b) => (b.confidence > a.confidence ? b : a));

function spreadEvidence(all: Measure[]): Evidence[] {
  const picked: Evidence[] = [];
  for (let i = 0; picked.length < 6 && all.some((m) => m.evidence[i]); i++) {
    for (const m of all) if (m.evidence[i] && picked.length < 6) picked.push(m.evidence[i]!);
  }
  return picked;
}

/** The middle value, after leaving out examples that are far from the others. */
function middle(all: Measure<number>[], far: number) {
  const center = weightedMedian(all);
  const off = median(all.map((m) => Math.abs(m.value - center)));
  const limit = Math.max(3 * 1.4826 * off, far * 0.1);
  const kept = all.length > 3 ? all.filter((m) => Math.abs(m.value - center) <= limit) : all;
  const value = weightedMedian(kept);
  const spread = mean(all.map((m) => Math.min(1, Math.abs(m.value - value) / far)));
  return { value: round(value, 4), agreement: 1 - spread };
}

function weightedMedian(all: Measure<number>[]): number {
  const sorted = [...all].sort((a, b) => a.value - b.value);
  const half = sorted.reduce((t, m) => t + m.confidence, 0) / 2;
  let sum = 0;
  for (const [i, m] of sorted.entries()) {
    sum += m.confidence;
    if (Math.abs(sum - half) < 1e-9 && sorted[i + 1]) return (m.value + sorted[i + 1]!.value) / 2;
    if (sum > half) return m.value;
  }
  return sorted.at(-1)!.value;
}

function vote(all: Measure[]) {
  const votes = new Map<unknown, number>();
  for (const m of all) votes.set(m.value, (votes.get(m.value) ?? 0) + m.confidence);
  const [value, most] = [...votes].reduce((a, b) => (b[1] > a[1] ? b : a));
  return { value, agreement: most / [...votes.values()].reduce((a, b) => a + b, 0) };
}

function mix(all: Measure<Record<string, number>>[]) {
  const keys = [...new Set(all.flatMap((m) => Object.keys(m.value)))];
  const total = all.reduce((t, m) => t + m.confidence, 0) || 1;
  const value = Object.fromEntries(
    keys.map((k) => [
      k,
      round(all.reduce((t, m) => t + (m.value[k] ?? 0) * m.confidence, 0) / total),
    ]),
  );
  const apart = mean(
    all.map((m) => keys.reduce((t, k) => t + Math.abs((m.value[k] ?? 0) - value[k]!), 0) / 2),
  );
  return { value, agreement: 1 - apart };
}

function curve(all: Measure<number[]>[]) {
  const value = all[0]!.value.map((_, i) => round(median(all.map((m) => m.value[i]!)), 2));
  const apart = mean(
    all.map((m) => mean(m.value.map((v, i) => Math.min(1, Math.abs(v - value[i]!))))),
  );
  return { value, agreement: 1 - apart };
}

/** Colours that several examples share come first. */
function colors(all: Measure<string | string[] | null>[]) {
  const single = !all.some((m) => Array.isArray(m.value));
  const groups: Array<{ color: string; weight: number }> = [];
  let without = 0;
  for (const m of all) {
    if (m.value === null) without += m.confidence;
    const list = m.value === null ? [] : [m.value].flat();
    for (const [i, color] of list.entries()) {
      const weight = m.confidence / (1 + i * 0.35);
      const near = groups.find((g) => colorDistance(fromHex(g.color), fromHex(color)) < 45);
      if (near) near.weight += weight;
      else groups.push({ color, weight });
    }
  }
  groups.sort((a, b) => b.weight - a.weight);
  const total = groups.reduce((t, g) => t + g.weight, 0) + without;
  if (single) {
    const best = groups[0];
    if (!best || without > best.weight) return { value: null, agreement: without / total };
    return { value: best.color, agreement: best.weight / total };
  }
  const kept = groups.slice(0, 5);
  return {
    value: kept.map((g) => g.color),
    agreement: clamp(kept.reduce((t, g) => t + g.weight, 0) / total),
  };
}
