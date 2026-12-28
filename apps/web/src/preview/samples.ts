/** Sound as plain samples: joining pieces without gaps, and playing faster at the same pitch. */

export const RATE = 48_000;
export type Stereo = [left: Float32Array, right: Float32Array];
export const silence = (length: number): Stereo => [
  new Float32Array(length),
  new Float32Array(length),
];

/** Hands out samples in order. `null` when there is nothing left; the last piece ends in silence. */
export interface Samples {
  read(count: number): Promise<Stereo | null>;
  close(): void;
}

type Pieces = AsyncGenerator<{ atMs: number; buffer: AudioBuffer }>;

/** 5 ms, so that sound which opens in the middle of a wave does not click. */
const OPENING = 240;

/**
 * Joins decoded pieces into one unbroken run of samples that starts exactly at `fromMs`. What lies
 * before `opensMs` is silent: it was cut off.
 */
export class Joined implements Samples {
  private readonly pieces: Pieces;
  /** Place in the file of the next sample to hand out. */
  private at: number;
  private piece: { at: number; channels: Stereo } | null = null;
  private done = false;
  private readonly opensAt: number;

  constructor(pieces: Pieces, fromMs: number, opensMs = Number.NEGATIVE_INFINITY) {
    this.pieces = pieces;
    this.at = Math.round((fromMs * RATE) / 1000);
    this.opensAt = Math.round((opensMs * RATE) / 1000);
  }

  async read(count: number) {
    const out = silence(count);
    const from = this.at;
    const to = from + count;
    let found = false;
    while (this.at < to) {
      if (!this.piece || this.piece.at + this.piece.channels[0].length <= this.at) {
        if (!(await this.next())) break;
        continue;
      }
      const { at, channels } = this.piece;
      const start = Math.max(at, this.at);
      const end = Math.min(at + channels[0].length, to);
      if (start < end) {
        for (const c of [0, 1] as const)
          out[c].set(channels[c].subarray(start - at, end - at), start - from);
        found = true;
      }
      this.at = Math.min(to, Math.max(start, end));
    }
    for (let at = from; at < Math.min(to, this.opensAt + OPENING); at++) {
      const gain = Math.max(0, at - this.opensAt) / OPENING;
      for (const channel of out) channel[at - from]! *= gain;
    }
    this.at = to;
    return found || !this.done ? out : null;
  }

  private async next(): Promise<boolean> {
    if (this.done) return false;
    const { value } = await this.pieces.next();
    if (!value) {
      this.done = true;
      return false;
    }
    const { buffer, atMs } = value;
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    this.piece = { at: Math.round((atMs * RATE) / 1000), channels: [left, right] };
    return true;
  }

  close() {
    void this.pieces.return(undefined);
  }
}

/** Sound is cut into overlapping slices this far apart: 20 ms. */
const HOP = 960;
/** A slice may come from this much earlier or later, wherever it fits the one before best. */
const SEEK = 480;
/** The search looks at every fourth sample, which is enough to line up voices and notes. */
const COARSE = 4;
const FADE = Float32Array.from(
  { length: HOP },
  (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / HOP),
);

/**
 * How much earlier in the file to begin when a sound is slowed down. Slices repeat then, and the
 * first copy comes too soon. Measured with short bursts of noise.
 */
export const earlierMs = (speed: number) => 21 * Math.max(0, 1 - speed);

/** Plays `speed` times as fast without changing the pitch. */
export class Stretched implements Samples {
  private readonly source: Samples;
  private readonly speed: number;
  private kept: Stereo = silence(0);
  /** Place in the source of the first kept sample. */
  private keptAt = 0;
  private slice = 0;
  private last = 0;
  private tail = silence(HOP);
  private ready: Stereo[] = [];
  private used = 0;
  private done = false;
  /** Where the source is over, once that is known. */
  private endsAt = Number.POSITIVE_INFINITY;

  constructor(source: Samples, speed: number) {
    this.source = source;
    this.speed = speed;
  }

  async read(count: number) {
    const out = silence(count);
    let filled = 0;
    while (filled < count) {
      const [slice] = this.ready;
      if (!slice) {
        if (this.done) break;
        this.ready.push(await this.nextSlice());
        continue;
      }
      const length = Math.min(count - filled, HOP - this.used);
      for (const c of [0, 1] as const)
        out[c].set(slice[c].subarray(this.used, this.used + length), filled);
      filled += length;
      this.used += length;
      if (this.used === HOP) {
        this.ready.shift();
        this.used = 0;
      }
    }
    return filled ? out : null;
  }

  private async nextSlice(): Promise<Stereo> {
    const wanted = Math.round(this.slice * HOP * this.speed);
    const natural = this.last + HOP;
    const earliest = Math.max(0, wanted - SEEK);
    await this.keep(Math.min(natural, earliest), Math.max(natural, wanted + SEEK) + 2 * HOP);
    const at = this.slice === 0 ? 0 : this.bestFit(natural, earliest, wanted + SEEK);
    const out = silence(HOP);
    const from = at - this.keptAt;
    for (const c of [0, 1] as const) {
      const kept = this.kept[c];
      for (let i = 0; i < HOP; i++) {
        const rising = this.slice === 0 ? 1 : FADE[i]!;
        out[c][i] = this.tail[c][i]! + kept[from + i]! * rising;
        this.tail[c][i] = kept[from + HOP + i]! * (1 - FADE[i]!);
      }
    }
    this.last = at;
    this.slice++;
    this.done = this.slice * HOP * this.speed >= this.endsAt;
    return out;
  }

  /** Where the sound looks most like what would have come next anyway. */
  private bestFit(natural: number, from: number, to: number): number {
    const [left, right] = this.kept;
    const base = natural - this.keptAt;
    let best = from;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let at = from; at <= to; at += COARSE) {
      const start = at - this.keptAt;
      let match = 0;
      let energy = 1e-6;
      for (let i = 0; i < HOP; i += COARSE) {
        const a = left[base + i]! + right[base + i]!;
        const b = left[start + i]! + right[start + i]!;
        match += a * b;
        energy += b * b;
      }
      const score = match / Math.sqrt(energy);
      if (score > bestScore) [best, bestScore] = [at, score];
    }
    return best;
  }

  /** Makes sure the source between two places is in memory, and forgets what came before. */
  private async keep(from: number, to: number) {
    const drop = Math.min(this.kept[0].length, Math.max(0, from - this.keptAt));
    const missing = to - this.keptAt - this.kept[0].length;
    if (missing <= 0) return;
    // At high speeds the next slice may start past everything read so far.
    const count = Math.max(missing, RATE / 5);
    const more = this.endsAt < Number.POSITIVE_INFINITY ? null : await this.source.read(count);
    // What was read before is still to be played, with silence after it.
    if (!more) this.endsAt = Math.min(this.endsAt, this.keptAt + this.kept[0].length);
    const left = this.kept[0].length - drop;
    const joined = silence(left + count);
    for (const c of [0, 1] as const) {
      joined[c].set(this.kept[c].subarray(drop));
      if (more) joined[c].set(more[c], left);
    }
    this.kept = joined;
    this.keptAt += drop;
  }

  close = () => this.source.close();
}
