import { clipEnd, type ProjectDoc, type SourcedClip } from "@picassio/core";
import { clipGain, EDGE_MS, soundRuns } from "@picassio/render";
import { type Ffmpeg, type Loudness, METER, type Output, plainSound, readMeter } from "./ffmpeg.ts";
import type { MediaInfo } from "./info.ts";

export const SAMPLE_RATE = 48_000;
const PER_MS = SAMPLE_RATE / 1000;
/** Volume is worked out this often and slides in between. */
const STEP = 5 * PER_MS;
const BLOCK = 20 * STEP;
const EDGE = EDGE_MS * PER_MS;
/** Files are opened this long before they are heard. */
const AHEAD = 5 * SAMPLE_RATE;
/** How much the pitch-keeping filter hears before the part that is wanted. */
const LEAD = 200 * PER_MS;

export interface SourceFile {
  path: string;
  info: MediaInfo;
}

/** A run of clips, in samples on the timeline. */
interface Stretch {
  clips: SourcedClip[];
  start: number;
  end: number;
}

const stretches = (doc: ProjectDoc): Stretch[] =>
  soundRuns(doc).map(({ clips, startMs, endMs }) => ({
    ...{ clips, start: startMs * PER_MS, end: endMs * PER_MS },
  }));

export const hasSound = (doc: ProjectDoc) => soundRuns(doc).length > 0;

/** Whether more than effects is heard. Rain or a hit alone stays as quiet as it was put. */
export const isLed = (doc: ProjectDoc, startMs: number, endMs: number) =>
  soundRuns({ ...doc, tracks: doc.tracks.filter((t) => t.role !== "sfx") }).some(
    (run) => run.startMs < endMs && run.endMs > startMs,
  );

/**
 * Changes the speed and keeps the pitch. `rubberband` makes held notes waver by up to 5 dB. One step
 * can at most double or halve the speed without losing sound.
 */
function changeSpeed(speed: number): string[] {
  const steps = Math.ceil(Math.abs(Math.log2(speed)));
  return Array(steps).fill(`atempo=${speed ** (1 / steps)}`);
}

/**
 * How early `changeSpeed` plays things, in milliseconds of output. Measured with tones and noise at
 * speeds from 0.25 to 8. What remains is about 10 ms, and up to 15 ms at a quarter of the speed.
 */
const earlyMs = (speed: number) => (speed > 1 ? 8 : 16 / speed - 8);

/** One stretch being read. Always gives the number of samples asked for. */
class Reader {
  readonly stretch: Stretch;
  private readonly output: Output;
  private at: number;

  constructor(
    ffmpeg: Ffmpeg,
    stretch: Stretch,
    file: SourceFile,
    from: number,
    signal: AbortSignal,
  ) {
    this.stretch = stretch;
    this.at = Math.max(stretch.start, from);
    const { inMs, speed } = stretch.clips[0]!;
    const sourceAt = (sample: number) => inMs * PER_MS + (sample - stretch.start) * speed;
    // The pitch-keeping filter needs a moment to settle too, so it starts early, in silence when
    // that is before the file begins. What it makes of that time is dropped.
    const lead = speed === 1 ? 0 : LEAD;
    const extra = speed === 1 ? 0 : Math.round(LEAD - earlyMs(speed) * PER_MS);
    const start = Math.round(sourceAt(this.at) - lead * speed);
    const last = Math.round(sourceAt(stretch.end) + (speed === 1 ? STEP : LEAD * speed));
    const seconds = (samples: number) => (samples / SAMPLE_RATE).toFixed(9);
    const { index, channels } = file.info.audio!;
    const filters = [
      plainSound(channels),
      `atrim=start=${seconds(Math.max(0, start))}:end=${seconds(last)}`,
      // Sound that begins later in the file than asked for stays late.
      `aresample=async=1:first_pts=${start}`,
      "asetpts=PTS-STARTPTS",
      ...(speed === 1 ? [] : [...changeSpeed(speed), `atrim=start_sample=${extra}`]),
      // FFmpeg would play a single channel more quietly on two.
      ...(channels === 1 ? ["pan=stereo|c0=c0|c1=c0"] : []),
    ];
    // Begins a little early, because sound decoders need a moment to settle. Seeking to 0 would
    // drop the packet that is in the file for that purpose.
    const early = Math.max(0, start - SAMPLE_RATE / 2);
    this.output = ffmpeg.open(
      ["-copyts", "-start_at_zero", ...(early ? ["-ss", seconds(early)] : [])].concat(
        ["-i", file.path, "-map", `0:${index}`, "-af", filters.join(",")],
        ["-ac", "2", "-ar", String(SAMPLE_RATE), "-f", "f32le", "pipe:1"],
      ),
      signal,
    );
  }

  /** Adds this stretch to a block that starts at `blockStart` on the timeline. */
  async addTo(block: Float32Array, blockStart: number, gainAt: (sample: number) => number) {
    const { start, end } = this.stretch;
    const from = Math.max(this.at, blockStart);
    const to = Math.min(end, blockStart + block.length / 2);
    if (to <= from) return;
    const sound = await this.next(to - from);
    this.at = to;
    for (let step = from; step < to; ) {
      const stepEnd = Math.min(to, (Math.floor(step / STEP) + 1) * STEP);
      const before = gainAt(step);
      const slope = (gainAt(Math.min(stepEnd, end - 1)) - before) / (stepEnd - step);
      for (let i = step; i < stepEnd; i++) {
        const edge = Math.min(1, (i - start + 0.5) / EDGE, (end - i - 0.5) / EDGE);
        const gain = (before + slope * (i - step)) * edge;
        const source = 2 * (i - from);
        const target = 2 * (i - blockStart);
        block[target] = block[target]! + (sound[source] ?? 0) * gain;
        block[target + 1] = block[target + 1]! + (sound[source + 1] ?? 0) * gain;
      }
      step = stepEnd;
    }
  }

  private async next(samples: number): Promise<Float32Array> {
    const sound = new Float32Array(samples * 2);
    await this.output.fill(Buffer.from(sound.buffer));
    return sound;
  }

  close = () => this.output.close();
}

/**
 * Mixes the sound of a part of the timeline into a WAV file of exactly that length, in one pass.
 * The master volume is left for `finishSound`.
 */
export async function mixSound(
  ffmpeg: Ffmpeg,
  doc: ProjectDoc,
  files: Record<string, SourceFile>,
  options: {
    startMs: number;
    durationMs: number;
    to: string;
    signal: AbortSignal;
    onProgress?: (fraction: number) => void;
  },
): Promise<Loudness> {
  const { signal, to, onProgress } = options;
  const begin = Math.round(options.startMs * PER_MS);
  const finish = begin + Math.round(options.durationMs * PER_MS);
  const waiting = stretches(doc)
    .filter((s) => s.end > begin && s.start < finish && files[s.clips[0]!.assetId]!.info.audio)
    .sort((a, b) => a.start - b.start);
  const readers = new Set<Reader>();

  const gainOf = ({ clips }: Stretch) => {
    let i = 0;
    return (sample: number) => {
      const time = Math.min(sample / PER_MS, clipEnd(clips.at(-1)!) - 1 / PER_MS);
      if (time < clips[i]!.startMs) i = 0;
      while (i < clips.length - 1 && clipEnd(clips[i]!) <= time) i++;
      return clipGain(doc, clips[i]!, time);
    };
  };
  const gains = new Map<Reader, (sample: number) => number>();

  try {
    const { log } = await ffmpeg.run(
      ["-f", "f32le", "-ar", String(SAMPLE_RATE), "-ac", "2", "-i", "pipe:0", "-af", METER].concat([
        "-c:a",
        "pcm_f32le",
        "-ar",
        String(SAMPLE_RATE),
        "-rf64",
        "auto",
        to,
      ]),
      {
        signal,
        timeoutMs: 24 * 3600_000,
        write: async (stdin) => {
          for (let at = begin; at < finish; at += BLOCK) {
            signal.throwIfAborted();
            while (waiting[0] && waiting[0].start < at + BLOCK + AHEAD) {
              const stretch = waiting.shift()!;
              const file = files[stretch.clips[0]!.assetId]!;
              const reader = new Reader(ffmpeg, stretch, file, begin, signal);
              readers.add(reader);
              gains.set(reader, gainOf(stretch));
            }
            const block = new Float32Array(2 * Math.min(BLOCK, finish - at));
            for (const reader of readers) {
              if (reader.stretch.start >= at + BLOCK) continue;
              await reader.addTo(block, at, gains.get(reader)!);
              if (reader.stretch.end > at + BLOCK) continue;
              readers.delete(reader);
              gains.delete(reader);
              await reader.close();
            }
            await new Promise<void>((resolve, reject) =>
              stdin.write(Buffer.from(block.buffer), (e) => (e ? reject(e) : resolve())),
            );
            onProgress?.((at - begin) / (finish - begin));
          }
          stdin.end();
        },
      },
    );
    return readMeter(log);
  } finally {
    await Promise.all([...readers].map((r) => r.close()));
  }
}

const TARGET_LUFS = -14;
const PEAK_DB = -1;
/** Quieter than this is noise. Making it louder would only make it worse. */
const MOST_GAIN_DB = 30;

/** How near the loudness has to come, and how often it may be tried. */
const NEAR_LU = 0.1;
const TRIES = 6;
/** Sharp sounds with silence between them never get so loud. Past this they are only torn. */
const MOST_PUSH_DB = 18;

/**
 * Filters that bring a mix to the loudness the big platforms play at, plus the project's master
 * volume, without ever passing the peak limit. The limiter takes some of the loudness away again, and
 * how much depends on the sound, so the result is measured and made louder until it is right.
 */
export async function finishSound(
  ffmpeg: Ffmpeg,
  path: string,
  mix: Loudness,
  { masterDb, normalise, signal }: { masterDb: number; normalise: boolean; signal?: AbortSignal },
): Promise<string> {
  const lift = normalise && Number.isFinite(mix.lufs) ? TARGET_LUFS - mix.lufs : 0;
  const first = Math.min(MOST_GAIN_DB, lift) + masterDb;
  const wanted = mix.lufs + first;
  let gain = first;
  let last = { gain, lufs: wanted };
  // At the usual rate, which is as loud and takes a tenth of the time.
  const heardAt = async (gain: number) => {
    const filters = [volumeBy(gain), LIMITER, "ebur128=framelog=quiet"].join(",");
    const { log } = await ffmpeg.run(["-i", path, "-af", filters, "-f", "null", "-"], {
      ...{ signal, timeoutMs: 3600_000 },
    });
    return readMeter(log);
  };
  for (let i = 0; normalise && isLimited(mix, gain) && i < TRIES; i++) {
    const { lufs } = await heardAt(gain);
    const missing = wanted - lufs;
    if (!(Math.abs(missing) > NEAR_LU)) break;
    // How much of the last step was heard tells how large the next one has to be.
    const heard = i ? (lufs - last.lufs) / (gain - last.gain) : 1;
    last = { gain, lufs };
    gain = Math.min(first + MOST_PUSH_DB, gain + missing / Math.min(1, Math.max(0.2, heard)));
    if (gain === last.gain) break;
  }
  return filtersFor(mix, gain);
}

const isLimited = (mix: Loudness, gain: number) => mix.truePeakDb + gain > PEAK_DB;
const volumeBy = (gain: number) => `volume=${gain.toFixed(3)}dB:precision=double`;
/** Encoding adds a little on top, so it aims half a decibel lower. */
const LIMITER = `alimiter=limit=${(10 ** ((PEAK_DB - 0.5) / 20)).toFixed(5)}:attack=3:release=60:level=false:latency=true`;

function filtersFor(mix: Loudness, gain: number): string {
  if (!isLimited(mix, gain)) return volumeBy(gain);
  // Limited at four times the rate, because peaks also happen between samples.
  const [fine, usual] = [4 * SAMPLE_RATE, SAMPLE_RATE].map((rate) => `aresample=${rate}`);
  return [volumeBy(gain), fine, LIMITER, usual].join(",");
}
