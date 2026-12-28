import type { FilmPlan } from "./plan.ts";
import type { Score } from "./schema.ts";
import { clamp, seeded } from "./sums.ts";

/**
 * Plays the music of a film. Every note is known and is played by sums here, so it costs nothing,
 * fits the pictures to the moment, and has no noise in it. It is quiet before each big moment.
 */

export const RATE = 48_000;
/** Left and right. */
export type Sound = [Float32Array, Float32Array];

/** Silence around a big moment, in seconds. It is what makes the moment big. */
const HUSH = { before: 0.55, after: 0.6 };
/** Beats in a bar. */
const BEATS = 4;

const NAMES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const KINDS: Record<string, number[]> = {
  ...{
    "": [0, 4, 7],
    m: [0, 3, 7],
    dim: [0, 3, 6],
    aug: [0, 4, 8],
    sus4: [0, 5, 7],
    sus2: [0, 2, 7],
  },
  ...{
    "7": [0, 4, 7, 10],
    m7: [0, 3, 7, 10],
    maj7: [0, 4, 7, 11],
    m6: [0, 3, 7, 9],
    "6": [0, 4, 7, 9],
  },
};
const pitch = (letter: string, sign: string) =>
  NAMES[letter.toLowerCase()]! + (sign === "#" ? 1 : sign === "b" ? -1 : 0);

/** "Dm" as steps above the lowest c, or nothing for a word that is no chord. */
export function chordOf(word: string): { root: number; steps: number[] } | undefined {
  const [, letter, sign, kind] = word.match(/^([A-G])([#b]?)(.*)$/) ?? [];
  const steps = KINDS[kind ?? "?"];
  return letter && steps ? { root: (pitch(letter, sign!) + 12) % 12, steps } : undefined;
}
/** "D5" as a number, where 69 is the a of a tuning fork. */
export function noteOf(word: string): number | undefined {
  const [, letter, sign, octave] = word.match(/^([A-Ga-g])([#b]?)([1-7])$/) ?? [];
  return letter ? 12 * (Number(octave) + 1) + pitch(letter, sign!) : undefined;
}
export const wordsOf = (text: string) => text.split(/[\s,|]+/).filter(Boolean);
const isRest = (word: string) => word === "-" || word === ".";

/** What in a score is no note or chord. */
export const unreadable = ({ chords, tune }: Score["parts"][number]) => [
  ...wordsOf(chords).filter((w) => !isRest(w) && !chordOf(w)),
  ...wordsOf(tune).filter((w) => !isRest(w) && noteOf(w) === undefined),
];

const hertz = (note: number) => 440 * 2 ** ((note - 69) / 12);
const TABLE = 2048;
const ROUND = Float32Array.from({ length: TABLE }, (_, i) => Math.sin((2 * Math.PI * i) / TABLE));
/** One wave of a bowed string. */
const BOWED = Float32Array.from({ length: TABLE }, (_, i) => {
  let sum = 0;
  for (let h = 1; h <= 7; h++) sum += Math.sin((2 * Math.PI * i * h) / TABLE) / h ** 1.55;
  return sum;
});

class Desk {
  readonly dry: Sound;
  readonly wet: Sound;
  private readonly random = seeded("score");
  readonly length: number;
  constructor(seconds: number) {
    this.length = Math.ceil(seconds * RATE);
    const silence = (): Sound => [new Float32Array(this.length), new Float32Array(this.length)];
    [this.dry, this.wet] = [silence(), silence()];
  }
  chance = () => this.random() * 2 - 1;
  /** `pan` goes from -1, left, to 1, and `room` is how much of the room is heard. */
  play(at: number, seconds: number, pan: number, room: number, wave: (i: number) => number) {
    const start = Math.max(0, Math.round(at * RATE));
    const count = Math.min(Math.round(seconds * RATE), this.length - start);
    const angle = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
    const [l, r] = [Math.cos(angle), Math.sin(angle)];
    // The end of a tone that is cut must not click.
    const soft = RATE * 0.02;
    for (let i = 0; i < count; i++) {
      const v = wave(i) * Math.min(1, (count - i) / soft);
      this.dry[0][start + i]! += v * l;
      this.dry[1][start + i]! += v * r;
      this.wet[0][start + i]! += v * l * room;
      this.wet[1][start + i]! += v * r * room;
    }
  }
  /** Tones that ring and die away: how high above the note, how loud, and how fast each goes. */
  private ring(
    at: number,
    note: number,
    loud: number,
    pan: number,
    room: number,
    seconds: number,
    tones: [number, number, number][],
  ) {
    const f = hertz(note);
    const human = loud * (1 + this.chance() * 0.08);
    const all = tones.map(([times, gain, fade]) => ({
      step: (f * times * TABLE) / RATE,
      gain: gain * human,
      keep: Math.exp(-fade / RATE),
      phase: 0,
    }));
    this.play(at + this.chance() * 0.005, seconds, pan, room, (i) => {
      let sum = 0;
      for (const tone of all) {
        sum += ROUND[tone.phase | 0]! * tone.gain;
        tone.phase = (tone.phase + tone.step) % TABLE;
        tone.gain *= tone.keep;
      }
      return sum * Math.min(1, i / 80);
    });
  }
  box = (at: number, note: number, loud: number, pan: number) =>
    this.ring(at, note, loud * 0.2, pan, 0.4, 2.4, [
      [1, 1, 2.1],
      [2.003, 0.32, 4.5],
      [5.42, 0.16, 14],
      [8.9, 0.05, 40],
    ]);
  marimba = (at: number, note: number, loud: number, pan: number) =>
    this.ring(at, note, loud * 0.3, pan, 0.22, 0.9, [
      [1, 1, 7],
      [3.93, 0.3, 18],
      [9.2, 0.1, 45],
    ]);
  piano = (at: number, note: number, loud: number, pan: number) =>
    this.ring(at, note, loud * 0.17, pan, 0.3, 2.2, [
      [1, 1, 1.9],
      [2.001, 0.5, 2.6],
      [3.004, 0.28, 3.6],
      [4.01, 0.14, 5],
      [5.02, 0.08, 8],
    ]);
  /** Low, twice, as a heart beats. The higher tones are what a phone can play. */
  heart(at: number, note: number, loud: number) {
    for (const [late, part] of [
      [0, 1],
      [0.17, 0.65],
    ] as const)
      this.ring(at + late, note, loud * part * 0.42, 0, 0.12, 0.4, [
        [1, 1, 13],
        [2, 0.6, 17],
        [3.1, 0.3, 26],
      ]);
  }
  pluck(at: number, note: number, loud: number, pan: number, hold = 0.5) {
    const size = Math.max(2, Math.floor(RATE / hertz(note)));
    const string = new Float32Array(size);
    let low = 0;
    let mean = 0;
    for (let i = 0; i < size; i++) {
      low += 0.35 * (this.chance() - low);
      string[i] = low;
      mean += low / size;
    }
    for (let i = 0; i < size; i++) string[i]! -= mean;
    let [k, last] = [0, 0];
    this.play(at, hold * 2, pan, 0.18, (i) => {
      const v = string[k]!;
      const next = (k + 1) % size;
      string[k] = 0.4985 * (v + string[next]!);
      k = next;
      last += 0.5 * (v - last);
      const x = i / RATE;
      return 0.7 * loud * last * Math.min(1, x / 0.002) * Math.exp((-x / hold) * 1.6);
    });
  }
  strings(
    at: number,
    seconds: number,
    notes: number[],
    loud: number,
    shape: (part: number) => number,
  ) {
    const count = Math.round(seconds * RATE);
    for (const note of notes) {
      for (let v = 0; v < 3; v++) {
        const step = (hertz(note + this.chance() * 0.05) * TABLE) / RATE;
        const [wobble, begin] = [(2 * Math.PI * (4.6 + v * 0.5)) / RATE, (this.chance() + 1) * 1.5];
        let phase = (begin * TABLE) / 3.1;
        this.play(at, seconds, this.chance() * 0.7, 0.45, (i) => {
          phase = (phase + step * (1 + 0.0035 * Math.sin(wobble * i + begin))) % TABLE;
          return 0.022 * loud * BOWED[phase | 0]! * shape(i / count);
        });
      }
    }
  }
  /** A small warm room, and then everything together. */
  finish(gate: (at: number) => number): Sound {
    for (const side of [0, 1] as const) {
      const [wet, dry] = [this.wet[side], this.dry[side]];
      const out = new Float32Array(this.length);
      for (const long of [2102, 2183, 2013, 1920, 1724, 1831]) {
        const line = new Float32Array(long + side * 23);
        let [k, low] = [0, 0];
        for (let i = 0; i < out.length; i++) {
          const y = line[k]!;
          low += 0.45 * (y - low);
          line[k] = wet[i]! + low * 0.8;
          if (++k === line.length) k = 0;
          out[i]! += y / 6;
        }
      }
      for (const long of [225, 556, 441, 341]) {
        const line = new Float32Array(long + side * 11);
        let k = 0;
        for (let i = 0; i < out.length; i++) {
          const [y, x] = [line[k]!, out[i]!];
          out[i] = y - x;
          line[k] = x + y * 0.5;
          if (++k === line.length) k = 0;
        }
      }
      for (let i = 0; i < out.length; i++) dry[i] = (dry[i]! + out[i]! * 0.55) * gate(i / RATE);
    }
    return loudest(this.dry, 0.8);
  }
}

function loudest(sound: Sound, to: number): Sound {
  let top = 0;
  for (const side of sound) for (const v of side) top = Math.max(top, Math.abs(v));
  if (top) for (const side of sound) for (let i = 0; i < side.length; i++) side[i]! *= to / top;
  return sound;
}

type Part = Score["parts"][number] & { from: number; to: number };

/**
 * The music for a film. It stops now and then with `yield`, because it takes a second or two and the
 * server has other things to do.
 */
export function* playScore({
  score,
  shots,
  seconds,
  sound,
}: Pick<FilmPlan, "score" | "shots" | "seconds" | "sound">): Generator<
  undefined,
  Sound | undefined
> {
  if (!score) return;
  const starts = new Map(shots.map((shot) => [shot.id, shot.from / 24]));
  const parts = score.parts
    .map((part) => ({ ...part, from: starts.get(part.shot) ?? 0 }))
    .sort((a, b) => a.from - b.from)
    .map((part, i, all): Part => ({ ...part, to: all[i + 1]?.from ?? seconds }));
  if (!parts.some((p) => wordsOf(`${p.chords} ${p.tune}`).some((w) => !isRest(w)))) return;
  const desk = new Desk(seconds);
  const hits = sound.noises.filter((n) => n.hit).map((n) => n.from);
  const isHushed = (at: number) =>
    hits.some((hit) => at > hit - HUSH.before && at < hit + HUSH.after);
  const beat = 60 / score.tempo;
  for (const part of parts) {
    const grow = (at: number) =>
      part.loud *
      (part.rise ? 0.45 + 0.9 * clamp((at - part.from) / (part.to - part.from)) ** 1.5 : 1);
    const plays = (what: Part["play"][number]) => part.play.includes(what);
    const chords = wordsOf(part.chords);
    const tune = wordsOf(part.tune);
    const bar = beat * BEATS;
    for (let b = 0; chords.length && part.from + b * bar < part.to - 0.1; b++) {
      const chord = chordOf(chords[b % chords.length]!);
      if (!chord) continue;
      const at = part.from + b * bar;
      const left = Math.min(bar, part.to - at);
      // The lowest string lies where a phone still plays something of it.
      const root = 36 + chord.root + (chord.root < 5 ? 12 : 0);
      const middle = chord.steps.map(
        (step) => 48 + ((chord.root + step) % 12) + (chord.root + step >= 12 ? 0 : 12),
      );
      const open = !isHushed(at);
      if (plays("strings") && open)
        desk.strings(
          at,
          left + 0.25,
          middle,
          grow(at),
          part.rise ? (p) => 0.35 + 0.65 * p : (p) => Math.sin(Math.PI * p) ** 0.6,
        );
      for (let i = 0; i < BEATS * 2; i++) {
        const when = at + (i * beat) / 2;
        if (when > part.to - 0.08 || isHushed(when)) continue;
        const loud = grow(when);
        if (plays("pluck"))
          desk.pluck(
            when,
            i % 4 ? middle[(i * 2) % middle.length]! - (i % 2 ? 0 : 12) : root,
            loud * (i % 4 ? 0.5 : 1),
            i % 2 ? 0.25 : -0.25,
          );
        if (plays("bass") && i % 4 === 0) desk.pluck(when, root, loud * 1.1, 0, 0.9);
        if (plays("heart") && i % 2 === 0) desk.heart(when, root, loud);
      }
      yield;
    }
    const lead = (["marimba", "piano"] as const).find(plays) ?? "box";
    for (let i = 0; tune.length && part.from + (i * beat) / 2 < part.to - 0.08; i++) {
      const at = part.from + (i * beat) / 2;
      const note = noteOf(tune[i % tune.length]!);
      if (note !== undefined && !isHushed(at))
        desk[lead](at, note, grow(at) * (i % 4 ? 0.75 : 1), i % 2 ? 0.35 : -0.35);
      if (i % 16 === 15) yield;
    }
  }
  yield;
  // What still rings stops short before a big moment, and before a part that is silent.
  const quiet = parts.filter((p) => !p.chords && !p.tune);
  const stops = [
    ...hits.map((hit) => [hit - 0.35, hit + HUSH.after] as const),
    ...quiet.map((p) => [p.from, p.to] as const),
  ];
  return desk.finish((at) => {
    let gate = clamp((seconds - at) / 0.4);
    for (const [from, to] of stops)
      if (at > from && at < to) gate = Math.min(gate, clamp(1 - (at - from) / 0.16));
    return gate;
  });
}

/** Sounds that are made here, for what the library has none for. Each is one hit on one thing. */
export const MADE: Record<
  string,
  { about: string; seconds: number; tones: [number, number, number][]; at?: [number, number][] }
> = {
  knock: {
    about: "one knock on a wooden door",
    seconds: 0.4,
    tones: [
      [172, 1, 22],
      [318, 0.8, 30],
      [523, 0.55, 42],
      [811, 0.35, 60],
      [1390, 0.2, 95],
      [2300, 0.1, 160],
    ],
  },
  step: {
    about: "one step on wood",
    seconds: 0.25,
    tones: [
      [118, 1, 34],
      [233, 0.7, 48],
      [410, 0.35, 80],
      [905, 0.1, 140],
    ],
  },
  rattle: {
    about: "a door handle that is tried",
    seconds: 0.8,
    tones: [
      [1180, 0.5, 55],
      [1960, 0.4, 80],
      [2870, 0.3, 90],
      [420, 0.7, 60],
    ],
    at: [
      [0, 0.7],
      [0.11, 0.5],
      [0.2, 0.9],
      [0.42, 0.6],
      [0.5, 1],
    ],
  },
  tap: {
    about: "a spoon on a bowl",
    seconds: 0.7,
    tones: [
      [2140, 1, 11],
      [3870, 0.5, 18],
      [5630, 0.22, 30],
    ],
  },
};

export function makeSound(name: string): Sound | undefined {
  const made = Object.hasOwn(MADE, name) ? MADE[name]! : undefined;
  if (!made) return;
  const one = new Float32Array(Math.round(made.seconds * RATE));
  for (const [late, loud] of made.at ?? [[0, 1]]) {
    for (let i = Math.round(late * RATE); i < one.length; i++) {
      const x = i / RATE - late;
      for (const [f, gain, fade] of made.tones)
        one[i]! +=
          loud * gain * Math.sin(2 * Math.PI * f * x) * Math.exp(-x * fade) * Math.min(1, x * 2000);
    }
  }
  for (let i = 0; i < 480; i++) one[one.length - 1 - i]! *= i / 480;
  return loudest([one, one.slice()], 0.8);
}

/** Two channels as a sound file with 16 bits. */
export function waveFile([left, right]: Sound): Uint8Array {
  const bytes = new Uint8Array(44 + left.length * 4);
  const view = new DataView(bytes.buffer);
  const text = (at: number, words: string) => {
    for (let i = 0; i < words.length; i++) bytes[at + i] = words.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, bytes.length - 44, true);
  for (let i = 0; i < left.length; i++) {
    view.setInt16(44 + i * 4, clamp(left[i]!, -1, 1) * 32767, true);
    view.setInt16(46 + i * 4, clamp(right[i]!, -1, 1) * 32767, true);
  }
  return bytes;
}
