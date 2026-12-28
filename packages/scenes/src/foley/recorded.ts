import { clamp } from "../sums.ts";
import type { Stuff } from "./make.ts";
import type { SoundName, Told } from "./sounds.ts";
import { KEPT, TAKES } from "./takes.ts";

/** The recorded sounds. What was not recorded, or sounds as good when it is drawn, is not in here. */

/** What goes on as long as its deed. All else ends by itself. */
const LASTS: readonly SoundName[] = ["creak", "rustle", "handle"];
/** Nobody recorded a dog, but its paws are small steps. */
const LIKE: Partial<Record<SoundName, [as: SoundName, speed: number]>> = {
  paws: ["step", 1.35],
  touch: ["put", 0.85],
};
const NEAR: Partial<Record<Stuff, Stuff>> = { sand: "grass" };

export class Recorded {
  private readonly last = new Map<string, number[]>();
  private readonly wave: Float32Array;
  /** `wave` is the whole of `takes.webm`, at 48 kHz. */
  constructor(wave: Float32Array) {
    this.wave = wave;
  }

  /** One take of the sound, never one of the last two, and never at quite the same pitch. */
  play(sound: SoundName, random: () => number, { stuff, size, seconds }: Told) {
    const [as, speed] = LIKE[sound] ?? [sound, 1];
    const key = [`${as} ${stuff}`, `${as} ${NEAR[stuff]}`, as].find((k) => Object.hasOwn(TAKES, k));
    if (!key) return;
    const takes = TAKES[key]!;
    const last = this.last.get(key) ?? [];
    const free = takes.map((_, n) => n).filter((n) => !last.includes(n));
    const chosen = free[Math.floor(random() * free.length)]!;
    this.last.set(key, [chosen, ...last].slice(0, Math.min(2, takes.length - 1)));

    const [from, count] = takes[chosen]!;
    // Something large sounds lower and longer.
    const step = clamp((speed * (0.95 + random() * 0.1)) / size ** 0.2, 0.7, 1.6);
    const whole = Math.floor((count - 1) / step);
    const wanted = LASTS.includes(sound) ? Math.max(0.15, seconds) * 48_000 : whole;
    const out = new Float32Array(Math.min(whole, Math.round(wanted)));
    const soft = Math.min(out.length / 2, 3600);
    for (let i = 0; i < out.length; i++) {
      const at = from + i * step;
      const [k, part] = [Math.floor(at), at % 1];
      const v = this.wave[k]! * (1 - part) + this.wave[k + 1]! * part;
      out[i] = (v / KEPT) * (out.length < whole ? Math.min(1, (out.length - i) / soft) : 1);
    }
    return out;
  }
}
