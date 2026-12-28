import { clamp, mix } from "../sums.ts";

/**
 * Makes the sound of things that touch, by sums. A struck body rings with tones of its own, and the
 * higher ones die sooner, faster in wood than in metal. Loose ground is many small breaks, water is
 * bubbles that rise in pitch, and cloth is soft noise. Chance is part of each sound, so two steps
 * are never the same.
 */

export const RATE = 48_000;

export const STUFFS = [
  ...(["wood", "stone", "metal", "glass", "hollow", "cloth"] as const),
  ...(["earth", "grass", "sand", "snow", "water"] as const),
] as const;
export type Stuff = (typeof STUFFS)[number];

interface Body {
  /** The lowest tone, in Hz, of a thing as large as a door or a table top. */
  low: number;
  /** The other tones, as times the lowest. */
  tones: number[];
  /** How much of a tone is lost with each wave. It is what tells wood from metal. */
  loss: number;
  /** The noise of the touch itself: from, to, and how long, in Hz and seconds. */
  touch: [number, number, number];
  noise: number;
}
const BODIES: Partial<Record<Stuff, Body>> = {
  wood: {
    low: 168,
    tones: [1, 1.72, 2.61, 3.9, 5.6, 8.3],
    loss: 0.034,
    touch: [700, 4200, 0.007],
    noise: 0.9,
  },
  stone: {
    low: 410,
    tones: [1, 2.3, 3.7, 6.1],
    loss: 0.06,
    touch: [1300, 7000, 0.006],
    noise: 1.6,
  },
  metal: {
    low: 520,
    tones: [1, 1.51, 2.76, 4.07, 5.4, 8.93],
    loss: 0.0028,
    touch: [2500, 9000, 0.003],
    noise: 0.5,
  },
  glass: {
    low: 1750,
    tones: [1, 1.83, 2.71, 4.2],
    loss: 0.0045,
    touch: [3000, 10000, 0.002],
    noise: 0.4,
  },
  hollow: {
    low: 260,
    tones: [1, 1.9, 3.2, 4.4],
    loss: 0.05,
    touch: [900, 5000, 0.004],
    noise: 0.6,
  },
};

/** Noise between two pitches. Made anew for each use, because it remembers. */
function band(low: number, high: number) {
  const [a, b] = [low, high].map((f) => 1 - Math.exp((-2 * Math.PI * f) / RATE)) as [
    number,
    number,
  ];
  let [l1, l2, h1, h2] = [0, 0, 0, 0];
  return (x: number) => {
    l1 += b * (x - l1);
    l2 += b * (l1 - l2);
    h1 += a * (l2 - h1);
    h2 += a * (l2 - h1 - h2);
    return l2 - h1 - h2;
  };
}

/** One sound on one track, put together from small parts. Times are seconds from its start. */
export class Maker {
  readonly out: Float32Array;
  readonly random: () => number;
  constructor(seconds: number, random: () => number) {
    this.out = new Float32Array(Math.ceil(seconds * RATE));
    this.random = random;
  }
  /** Near `value`, up to `part` more or less. */
  near = (value: number, part = 0.06) => value * (1 + (this.random() * 2 - 1) * part);
  between = (low: number, high: number) => mix(low, high, this.random());

  private add(at: number, seconds: number, wave: (x: number, i: number) => number) {
    const start = Math.max(0, Math.round(at * RATE));
    const end = Math.min(this.out.length, start + Math.round(seconds * RATE));
    for (let i = start; i < end; i++) this.out[i]! += wave((i - start) / RATE, i - start);
  }

  /** A tone that begins at once and dies away. `to` is what its pitch goes towards. */
  tone(at: number, pitch: number, loud: number, fade: number, to = pitch, glide = 0.1) {
    let phase = 0;
    this.add(at, Math.min(6 / fade, 4), (x) => {
      phase += (2 * Math.PI * (to + (pitch - to) * Math.exp(-x / glide))) / RATE;
      return loud * Math.sin(phase) * Math.exp(-x * fade) * Math.min(1, x * 1500);
    });
  }

  noise(at: number, low: number, high: number, loud: number, rise: number, fade: number) {
    const through = band(low, high);
    // The narrower the band, the less of the noise is left.
    const lift = loud * Math.sqrt(RATE / 2 / Math.max(200, high - low)) * 0.7;
    this.add(
      at,
      rise + fade * 6,
      (x) =>
        lift * through(this.random() * 2 - 1) * (x < rise ? x / rise : Math.exp((rise - x) / fade)),
    );
  }

  /** Noise with a shape of its own, for what goes on for a while. `shape` is told 0 to 1. */
  wash(at: number, seconds: number, low: number, high: number, shape: (k: number) => number) {
    const through = band(low, high);
    const lift = Math.sqrt(RATE / 2 / Math.max(200, high - low)) * 0.7;
    this.add(at, seconds, (x) => lift * through(this.random() * 2 - 1) * shape(x / seconds));
  }

  /** Many small breaks, as of gravel, snow, or a dry leaf. */
  grains(
    at: number,
    seconds: number,
    count: number,
    low: number,
    high: number,
    loud: number,
    shape: (k: number) => number = (k) => Math.sin(Math.PI * k ** 0.6),
  ) {
    for (let n = 0; n < count; n++) {
      const k = this.random();
      const pitch = low * (high / low) ** this.random();
      // A few are much louder than the rest, as in real gravel.
      const size = loud * shape(k) * (0.12 + 0.88 * this.random() ** 4);
      this.noise(
        at + k * seconds,
        pitch * 0.7,
        pitch * 1.4,
        size,
        0.0004,
        this.between(0.001, 0.005),
      );
    }
  }

  /** Something struck. `hard` is the finger or fist at 0.3, a boot at 0.6, and metal at 1. */
  strike(at: number, stuff: Stuff, loud = 1, { hard = 0.6, size = 1 } = {}) {
    const body = BODIES[stuff];
    if (!body) return this.press(at, stuff, loud, size);
    // Something soft stays longer on the thing, and wakes only its lower tones.
    const most = 500 * 24 ** hard;
    const base = this.near(body.low, 0.05) / Math.sqrt(size);
    for (const [i, times] of body.tones.entries()) {
      const pitch = base * times * this.near(1, 0.025);
      if (pitch > 16_000) break;
      const gain = this.between(0.45, 1) / (1 + (pitch / most) ** 2) / (1 + i * 0.22);
      this.tone(at, pitch, loud * gain * 0.6, Math.PI * pitch * body.loss + 5);
    }
    const [low, high, fade] = body.touch;
    this.noise(at, low, Math.min(high, most * 1.6), loud * body.noise * 0.5, 0.0006, fade);
  }

  /** What does not ring: earth, sand, snow, water, cloth. */
  press(at: number, stuff: Stuff, loud = 1, size = 1) {
    const low = this.near(1, 0.1) / Math.sqrt(size);
    switch (stuff) {
      case "cloth":
        this.tone(at, 130 * low, loud * 0.5, 38, 85 * low, 0.03);
        this.noise(at, 180, 1500, loud * 0.6, 0.006, 0.03);
        break;
      case "grass":
        this.tone(at, 105 * low, loud * 0.12, 40, 70 * low, 0.03);
        this.noise(at, 250, 1400, loud * 0.3, 0.004, 0.03);
        this.noise(at, 1200, 5200, loud * 0.35, 0.012, 0.035);
        this.grains(at, 0.13, 26, 1500, 6500, loud * 0.8);
        break;
      case "sand":
        this.tone(at, 95 * low, loud * 0.12, 40, 65 * low, 0.03);
        this.noise(at, 500, 4200, loud * 0.5, 0.012, 0.045);
        this.grains(at, 0.15, 50, 1200, 5000, loud * 0.5);
        break;
      case "snow":
        // Dry snow breaks in small steps under the foot, twice: as it takes the weight, and as it gives.
        this.noise(at, 300, 2400, loud * 0.7, 0.006, 0.04);
        this.grains(at, 0.12, 60, 900, 4200, loud);
        this.grains(at + 0.1, 0.12, 40, 700, 3000, loud * 0.6);
        break;
      case "water":
        this.splash(at, loud, size);
        break;
      default:
        this.tone(at, 112 * low, loud * 0.3, 34, 68 * low, 0.03);
        this.noise(at, 220, 1700, loud * 0.8, 0.002, 0.028);
        this.grains(at, 0.09, 18, 900, 3600, loud * 0.5);
    }
  }

  /** A bubble in water sounds higher the smaller it is, and rises as it comes up. `wide` in millimetres. */
  bubble(at: number, wide: number, loud: number) {
    const r = wide / 2000;
    const pitch = 3 / r;
    const fade = 0.13 / r + 0.0072 * r ** -1.5;
    let phase = 0;
    this.add(at, 6 / fade, (x) => {
      phase += (2 * Math.PI * pitch * (1 + 0.1 * fade * x)) / RATE;
      return loud * Math.sin(phase) * Math.exp(-fade * x) * Math.min(1, x * 3000);
    });
  }
  splash(at: number, loud = 1, size = 1) {
    this.noise(at, 500, 6500, loud * 0.5, 0.008, 0.05 * size);
    this.grains(at + 0.02, 0.3 * size, 40, 1800, 7000, loud * 0.35, (k) => 1 - k);
    const count = Math.round(16 * size);
    for (let n = 0; n < count; n++) {
      const late = this.random() ** 1.6 * 0.4 * size;
      this.bubble(at + 0.015 + late, this.between(2.2, 11), loud * this.between(0.08, 0.4));
    }
  }

  /** Wood or metal that sticks and slips. `speed` is told 0 to 1, and gives how fast it moves. */
  creak(at: number, seconds: number, loud: number, speed: (k: number) => number) {
    const rings = [430, 780, 1240, 2150, 3300].map((f) => this.near(f, 0.12));
    let [when, last] = [0, 1];
    while (when < seconds) {
      const v = clamp(speed(when / seconds));
      // Each slip is near the last one, so that it sings and does not rattle.
      last = clamp(last * this.near(1, 0.18), 0.6, 1.6);
      when += last / mix(9, 120, v);
      if (v < 0.03) continue;
      const gain = loud * (0.25 + 0.75 * v) * this.between(0.35, 1);
      // Pressed harder, it sounds higher.
      for (const [i, pitch] of rings.entries())
        this.tone(
          at + when,
          this.near(pitch * (0.85 + 0.3 * v), 0.015),
          (gain * 0.3) / (1 + Math.abs(i - 1) * 0.5),
          90 + i * 60,
        );
    }
  }

  /** Brings the loudest moment to 1, and lets the end run out. */
  done(): Float32Array {
    const { out } = this;
    let top = 0;
    for (const v of out) top = Math.max(top, Math.abs(v));
    const soft = Math.min(out.length, 960);
    for (let i = 0; i < out.length; i++)
      out[i] = (out[i]! / (top || 1)) * Math.min(1, (out.length - i) / soft);
    return out;
  }
}
