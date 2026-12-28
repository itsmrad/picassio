import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { installed } from "../../src/env.ts";

/** Draws and plays short videos whose style is known exactly, to check the analyser against. */

export const FFMPEG = process.env.FFMPEG_PATH || installed("ffmpeg");
export const FFPROBE = process.env.FFPROBE_PATH || installed("ffprobe");

type Rgb = [number, number, number];
interface Picture {
  width: number;
  height: number;
  data: Uint8Array;
}
export interface PlannedShot {
  seconds: number;
  scene: number;
  /** Size of the picture at the start; 1 shows all of it. */
  zoom?: number;
  /** Percent bigger each second. */
  drift?: number;
  /** Moves closer in a moment, in the middle of the shot. */
  quickZoom?: { scale: number; atMs: number; lengthMs: number };
  opensWith?: "crossfade" | "fadeBlack" | "slideLeft" | "wipe";
}
export interface PlannedCue {
  words: string[];
  startMs: number;
  endMs: number;
}
export interface Plan {
  width: number;
  height: number;
  fps: number;
  look: "photo" | "ink";
  tint: { warmth: number; saturation: number };
  grain?: number;
  /** Each drawing stays for this many frames. */
  hold?: number;
  lineWeight?: number;
  paper?: Rgb;
  shots: PlannedShot[];
  transitionMs?: number;
  captions?: {
    cues: PlannedCue[];
    y: number;
    /** Font size as a fraction of the height. */
    size: number;
    color: string;
    highlight?: string;
  };
  music?: { bpm: number; db: number; duckDb?: number };
  speech?: Array<[number, number]>;
}

export function random(seed: number) {
  let state = seed * 2654435761 + 1;
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return ((state ^ (state >>> 13)) >>> 0) / 2 ** 32;
  };
}

const wave = (x: number, y: number, seed: number) => {
  let total = 0;
  for (let k = 1; k <= 5; k++) {
    const a = seed * 1.7 + k * 2.4;
    total += Math.sin(x * k * 5.1 * Math.cos(a) + y * k * 4.3 * Math.sin(a) + seed * k) / k;
  }
  return total / 2.3;
};

/** Something with the softness and detail of a filmed place. */
function photo(width: number, height: number, seed: number, tint: Plan["tint"]): Picture {
  const data = new Uint8Array(width * height * 3);
  const next = random(seed + 11);
  const spots = Array.from({ length: 22 }, () => ({
    x: next() * (width / height),
    y: next(),
    r: 0.03 + next() * 0.16,
    light: next() * 130 - 60,
    hue: next(),
  }));
  const base = 95 + next() * 60;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = [x / height, y / height];
      let light = base + 34 * wave(u, v, seed) + 11 * wave(u * 9, v * 9, seed + 3);
      let hue = 0.5 + 0.4 * wave(u * 0.6, v * 0.6, seed + 7);
      for (const s of spots) {
        const d = Math.hypot(u - s.x, v - s.y);
        if (d < s.r) {
          light += s.light;
          hue = s.hue;
        }
      }
      const strength = 120 * tint.saturation;
      const i = (y * width + x) * 3;
      const paint = [
        light + (hue - 0.5) * strength + 60 * tint.warmth,
        light - Math.abs(hue - 0.5) * strength * 0.3,
        light - (hue - 0.5) * strength - 60 * tint.warmth,
      ];
      for (let c = 0; c < 3; c++) data[i + c] = Math.min(235, Math.max(16, paint[c]!));
    }
  }
  return { width, height, data };
}

/** Flat colours with a dark outline on plain paper. */
function ink(width: number, height: number, seed: number, line: number, paper: Rgb): Picture {
  const data = new Uint8Array(width * height * 3);
  const next = random(seed + 5);
  const fills: Rgb[] = [
    [226, 86, 70],
    [70, 132, 186],
    [244, 190, 72],
    [246, 240, 228],
  ];
  const shapes = Array.from({ length: 5 }, (_, i) => ({
    x: (0.25 + next() * 0.5) * (width / height),
    y: 0.3 + next() * 0.4,
    r: 0.09 + next() * 0.13,
    fill: fills[(seed + i) % fills.length]!,
  }));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let color = paper;
      for (const s of shapes) {
        const d = Math.hypot(x / height - s.x, (y / height - s.y) * 1.1);
        if (d < s.r) color = d > s.r - line ? [22, 20, 24] : s.fill;
      }
      const i = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) data[i + c] = color[c]!;
    }
  }
  return { width, height, data };
}

/** Writes the video and returns its path. */
export async function makeReference(dir: string, name: string, plan: Plan): Promise<string> {
  const path = join(dir, `${name}.mp4`);
  const seconds = plan.shots.reduce((t, s) => t + s.seconds, 0);
  const wav = join(dir, `${name}.wav`);
  await writeFile(wav, makeSound(plan, seconds));
  const filters: string[] = [];
  if (plan.captions) {
    const ass = join(dir, `${name}.ass`);
    await writeFile(ass, makeSubtitles(plan));
    filters.push(`ass=${ass}`);
  }
  if (plan.grain) filters.push(`noise=alls=${plan.grain}:allf=t`);
  const child = spawn(
    FFMPEG,
    [
      ...["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24"],
      ...["-s", `${plan.width}x${plan.height}`, "-r", String(plan.fps), "-i", "pipe:0", "-i", wav],
      ...(filters.length ? ["-vf", filters.join(",")] : []),
      ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"],
      ...["-c:a", "aac", "-b:a", "160k", "-shortest", path],
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const closed = new Promise<void>((resolve, reject) =>
    child.on("close", (code) => (code ? reject(new Error(`ffmpeg ${code}`)) : resolve())),
  );
  for (const frame of drawFrames(plan)) {
    if (!child.stdin.write(frame)) await new Promise((r) => child.stdin.once("drain", r));
  }
  child.stdin.end();
  await closed;
  return path;
}

function* drawFrames(plan: Plan): Generator<Buffer> {
  const { width, height, fps } = plan;
  const scenes = new Map<number, Picture>();
  const scene = (n: number) => {
    let picture = scenes.get(n);
    if (!picture) {
      picture =
        plan.look === "photo"
          ? photo(width, height, n, plan.tint)
          : ink(width, height, n, plan.lineWeight ?? 0.01, plan.paper ?? [240, 232, 214]);
      scenes.set(n, picture);
    }
    return picture;
  };
  const fade = Math.round(((plan.transitionMs ?? 500) / 1000) * fps);
  let frame = 0;
  let previous: { shot: PlannedShot; frames: number } | null = null;
  for (const shot of plan.shots) {
    const frames = Math.round(shot.seconds * fps);
    for (let i = 0; i < frames; i++, frame++) {
      const held = plan.hold ? Math.floor(frame / plan.hold) * plan.hold : frame;
      const wobble = plan.look === "ink" ? Math.sin((held / fps) * 5) * 0.035 : 0;
      const at = plan.look === "ink" ? held - (frame - i) : i;
      const picture = view(scene(shot.scene), shot, Math.max(0, at) / fps, wobble);
      const mix = shot.opensWith && i < fade ? (i + 1) / (fade + 1) : 1;
      if (mix < 1 && previous) {
        const from = previous.shot;
        const old = view(scene(from.scene), from, (previous.frames + i) / fps, 0);
        transition(picture, old, mix, shot.opensWith!, width, height);
      }
      yield Buffer.from(picture);
    }
    previous = { shot, frames };
  }
}

function view(picture: Picture, shot: PlannedShot, t: number, wobble: number): Uint8Array {
  const { width, height, data } = picture;
  const out = new Uint8Array(data.length);
  const { scale, atMs, lengthMs } = shot.quickZoom ?? { scale: 1, atMs: 0, lengthMs: 1 };
  const part = Math.min(1, Math.max(0, (t * 1000 - atMs) / lengthMs));
  const zoom = (shot.zoom ?? 1) * (1 + (shot.drift ?? 0) / 100) ** t * scale ** part;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(height - 1.001, Math.max(0, (y - height / 2) / zoom + height / 2));
    const iy = sy | 0;
    const fy = sy - iy;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(
        width - 1.001,
        Math.max(0, (x - width / 2) / zoom + width / 2 + wobble * height * (y / height - 0.5)),
      );
      const ix = sx | 0;
      const fx = sx - ix;
      const from = (iy * width + ix) * 3;
      const to = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) {
        const top = data[from + c]! * (1 - fx) + data[from + 3 + c]! * fx;
        const low = (iy + 1) * width * 3 + ix * 3 + c;
        out[to + c] = top * (1 - fy) + (data[low]! * (1 - fx) + data[low + 3]! * fx) * fy;
      }
    }
  }
  return out;
}

function transition(
  now: Uint8Array,
  old: Uint8Array,
  mix: number,
  kind: NonNullable<PlannedShot["opensWith"]>,
  width: number,
  height: number,
) {
  const fresh = Uint8Array.from(now);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const moved = Math.round(mix * width);
      for (let c = 0; c < 3; c++) {
        const [a, b] = [old[i + c]!, fresh[i + c]!];
        if (kind === "crossfade") now[i + c] = a * (1 - mix) + b * mix;
        else if (kind === "fadeBlack")
          now[i + c] = mix < 0.5 ? a * (1 - 2 * mix) : b * (2 * mix - 1);
        else if (kind === "wipe") now[i + c] = x < moved ? b : a;
        else {
          const nx = x - (width - moved);
          now[i + c] =
            nx >= 0 ? fresh[(y * width + nx) * 3 + c]! : old[(y * width + x + moved) * 3 + c]!;
        }
      }
    }
  }
}

function makeSubtitles({ captions, width, height }: Plan): string {
  const { cues, y, size, color, highlight } = captions!;
  const bgr = (hex: string) => `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`;
  const time = (ms: number) => new Date(ms).toISOString().slice(12, 22);
  const lines = cues.flatMap(({ words, startMs, endMs }) => {
    const each = (endMs - startMs) / words.length;
    const at = `{\\an5\\pos(${width / 2},${Math.round(y * height)})}`;
    if (!highlight) {
      return [`Dialogue: 0,${time(startMs)},${time(endMs)},A,,0,0,0,,${at}${words.join(" ")}`];
    }
    return words.map((_, spoken) => {
      const text = words
        .map((w, i) => (i === spoken ? `{\\c${bgr(highlight)}&}${w}{\\c${bgr(color)}&}` : w))
        .join(" ");
      return `Dialogue: 0,${time(startMs + each * spoken)},${time(startMs + each * (spoken + 1))},A,,0,0,0,,${at}${text}`;
    });
  });
  return [
    "[Script Info]",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment",
    `Style: A,DejaVu Sans,${Math.round(size * height)},${bgr(color)},&H00000000,&H00000000,-1,1,${Math.max(1, size * height * 0.06).toFixed(1)},0,5`,
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...lines,
  ].join("\n");
}

const RATE = 22_050;

/** Drums and a chord, with bursts of voice-like sound where someone speaks. */
function makeSound({ music, speech = [] }: Plan, seconds: number): Buffer {
  const n = Math.round(seconds * RATE);
  const mix = new Float32Array(n);
  const next = random(3);
  const speaking = (t: number, slack: number) =>
    speech.some(([a, b]) => t * 1000 > a - 10 && t * 1000 < b + slack);
  if (music) {
    const level = 10 ** (music.db / 20);
    const beat = 60 / music.bpm;
    let duck = 1;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const into = t % beat;
      const drum = Math.sin(2 * Math.PI * 60 * into) * Math.exp(-into * 18) * 1.6;
      const hat = (next() - 0.5) * Math.exp(-(t % (beat / 2)) * 90) * 0.7;
      const chord = [220, 277.2, 329.6].reduce((s, f) => s + Math.sin(2 * Math.PI * f * t), 0) / 5;
      const target = music.duckDb && speaking(t, 500) ? 10 ** (-music.duckDb / 20) : 1;
      duck += (target - duck) * 0.0008;
      mix[i] = (drum + hat + chord) * level * duck;
    }
  }
  for (const [from, to] of speech) {
    for (let i = Math.round((from / 1000) * RATE); i < Math.min(n, (to / 1000) * RATE); i++) {
      const t = i / RATE;
      const syllable = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4.5 * t);
      let voice = 0;
      for (let k = 1; k <= 14; k++)
        voice += Math.sin(2 * Math.PI * 135 * k * t + k) / (1 + k * 0.4);
      mix[i]! += voice * 0.09 * syllable;
    }
  }
  const out = Buffer.alloc(44 + n * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + n * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix[i]!)) * 32767), 44 + i * 2);
  }
  return out;
}

const cues = (words: string, perCue: number, startMs: number, wordMs: number, gapMs = 0) => {
  const all = words.split(" ");
  const list: PlannedCue[] = [];
  let at = startMs;
  for (let i = 0; i < all.length; i += perCue) {
    const group = all.slice(i, i + perCue);
    list.push({ words: group, startMs: at, endMs: at + group.length * wordMs });
    at += group.length * wordMs + gapMs;
  }
  return list;
};
const SCRIPT =
  "THIS IS THE FASTEST WAY TO BUILD A TINY HOUSE WITH ONLY THREE TOOLS AND NO PLAN AT ALL BUT " +
  "FIRST WE NEED TO FIND WOOD";

/** One quick shot per two beats, closer on every second one, loud captions, warm strong colours. */
export const FAST: Plan = {
  width: 270,
  height: 480,
  fps: 30,
  look: "photo",
  tint: { warmth: 0.45, saturation: 1 },
  grain: 6,
  shots: Array.from({ length: 12 }, (_, i) => ({
    seconds: 1,
    scene: Math.floor(i / 4),
    zoom: i % 2 ? 1.3 : 1,
  })),
  captions: {
    cues: cues(SCRIPT, 3, 200, 420),
    y: 0.66,
    size: 0.06,
    color: "#ffffff",
    highlight: "#ffd84d",
  },
  music: { bpm: 120, db: -22 },
  speech: Array.from({ length: 8 }, (_, i): [number, number] => [200 + i * 1500, 1550 + i * 1500]),
};

/** Long fading shots that creep closer, cool pale colours, grain, slow music, wide pauses. */
export const CALM: Plan = {
  width: 480,
  height: 270,
  fps: 24,
  look: "photo",
  tint: { warmth: -0.3, saturation: 0.25 },
  grain: 14,
  transitionMs: 800,
  shots: Array.from({ length: 4 }, (_, i) => ({
    seconds: 4,
    scene: 40 + i,
    drift: 2,
    ...(i > 0 && { opensWith: "crossfade" as const }),
  })),
  music: { bpm: 76, db: -20, duckDb: 10 },
  speech: [
    [2000, 4000],
    [4900, 6900],
    [10_000, 12_000],
    [12_900, 14_000],
  ],
};

/** Outlined flat drawings held for two frames each, on plain paper, with hard cuts. */
export const INK: Plan = {
  width: 480,
  height: 270,
  fps: 24,
  look: "ink",
  tint: { warmth: 0, saturation: 1 },
  hold: 2,
  lineWeight: 0.014,
  shots: Array.from({ length: 5 }, (_, i) => ({ seconds: 2.5, scene: i })),
  music: { bpm: 96, db: -18 },
};

export const words = (plan: Plan) =>
  (plan.captions?.cues ?? []).flatMap((cue) => {
    const each = (cue.endMs - cue.startMs) / cue.words.length;
    return cue.words.map((text, i) => ({
      text,
      startMs: Math.round(cue.startMs + i * each),
      endMs: Math.round(cue.startMs + (i + 1) * each),
    }));
  });

/** The transcript of a reference: its captions, or else a word for every 300 ms of speech. */
export const spoken = (plan: Plan) =>
  plan.captions
    ? words(plan)
    : (plan.speech ?? []).flatMap(([from, to]) => {
        const count = Math.round((to - from) / 300);
        const at = (i: number) => Math.round(from + ((to - from) * i) / count);
        return Array.from({ length: count }, (_, i) => ({
          text: "word",
          startMs: at(i),
          endMs: at(i + 1),
        }));
      });
