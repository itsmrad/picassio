import { clamp } from "./sums.ts";

/** What a mouth does while somebody speaks: how far it opens, and 1 for a round one, -1 for a wide one. */
export interface Lips {
  open: number;
  round: number;
}

const SHAPES: [RegExp, Lips][] = [
  // Lips meet for these, and that is what an eye looks for.
  [/[mbpмбпمبمपफबभम]/u, { open: 0.04, round: 0.1 }],
  [/[fvфв]/u, { open: 0.2, round: -0.2 }],
  [/[aàáâãäåаآاअआा]/u, { open: 1, round: -0.1 }],
  [/[oòóôõöоओऔोौ]/u, { open: 0.82, round: 0.9 }],
  [/[uwùúûüуюوउऊुू]/u, { open: 0.45, round: 1 }],
  [/[eèéêëеэएऐेै]/u, { open: 0.66, round: -0.6 }],
  [/[iyìíîïиыيइईिी]/u, { open: 0.42, round: -0.9 }],
];
const OTHER: Lips = { open: 0.36, round: -0.15 };
/** Letters without a sign of their own for a vowel, as in Hindi, are said with a short a. */
const OPEN_LETTER = /[\u0900-\u0dff]/u;

const lipsOf = (letter: string): Lips =>
  SHAPES.find(([letters]) => letters.test(letter))?.[1] ??
  (OPEN_LETTER.test(letter) ? { open: 0.6, round: -0.1 } : OTHER);

/**
 * Lips for a moment of a spoken line. `sounded` is how much of the voice was heard by now, from 0 to
 * 1, so that the letters stop where the voice does. `loud` is how loud it is, and silence shuts them.
 */
export function lipsAt(text: string, sounded: number, loud: number): Lips {
  const letters = [...text.toLowerCase()].filter((c) => /[\p{L}\p{M}]/u.test(c));
  if (!letters.length || loud < 0.06) return { open: 0, round: 0 };
  const at = clamp(sounded) * letters.length;
  // A picture is longer than a letter, so what is seen lies between two of them.
  const from = Math.floor(at - 0.5);
  const k = at - 0.5 - from;
  const [a, b] = [0, 1].map((n) => lipsOf(letters[clamp(from + n, 0, letters.length - 1)]!)) as [
    Lips,
    Lips,
  ];
  // One pair that meets is always seen to meet.
  const shut = Math.min(a.open, b.open) < 0.1 && Math.abs(k - 0.5) < 0.5;
  const open = shut
    ? Math.min(a.open, b.open) + 0.1 * Math.abs(k - 0.5)
    : a.open + (b.open - a.open) * k;
  return { open: clamp(open * clamp(loud * 1.5)), round: a.round + (b.round - a.round) * k };
}

/** How much of a voice was heard by a moment. `loud` has one digit for each frame. */
export function soundedAt(loud: string | undefined, seconds: number, whole: number): number {
  if (!loud) return clamp(seconds / whole);
  const digits = [...loud].map((c) => (Number(c) > 2 ? 1 : 0));
  const total = digits.reduce<number>((sum, n) => sum + n, 0) || 1;
  const frame = clamp(seconds * 24, 0, digits.length);
  const done = digits.slice(0, Math.floor(frame)).reduce<number>((sum, n) => sum + n, 0);
  return clamp((done + (digits[Math.floor(frame)] ?? 0) * (frame % 1)) / total);
}
