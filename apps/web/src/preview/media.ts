import {
  ALL_FORMATS,
  AudioBufferSink,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  UrlSource,
  type VideoSample,
  VideoSampleSink,
} from "mediabunny";
import { openInElement } from "./element-media.ts";
import { CACHE_BYTES, playsAsIs, type ReadBytes } from "./original.ts";

/** Reads pictures and sound out of preview files. Times are milliseconds inside the file. */

export interface Picture {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** Nothing shows through it, which lets the renderer take a faster way. */
  opaque?: boolean;
}

export interface SourceFile {
  /** The picture at a moment if it was read not long ago. */
  held(ms: number): Picture | null;
  /** Reads the picture at a moment, after which `held` has it. */
  load(ms: number): Promise<void>;
  /** Pictures one after another, for playing. `speed` is file time for each moment of real time. */
  stream(ms: number, speed: number): Stream;
  /** Sound from a moment on, in pieces. */
  sound(ms: number): AsyncGenerator<{ atMs: number; buffer: AudioBuffer }>;
  /** Something is reading from it, so it has to stay open. */
  readonly busy: boolean;
  close(): void;
}

/** The file is fine, but this browser has no way to show or play it. */
export class UnplayableError extends Error {}

export interface Stream {
  /**
   * The picture at a moment. `late` means the right one is not here yet, so this is an older one.
   * Draw it at once: it may be gone in the next moment.
   */
  at(ms: number): { picture: Picture | null; late: boolean };
  /** Resolves when `at` has the picture for this moment, or when there will never be one. */
  ready(ms: number): Promise<void>;
  /** Reading broke off, so there are no more pictures. */
  readonly failed?: boolean;
  close(): void;
}

/** Clip edges are rounded to whole milliseconds, so a frame may be asked for up to 1 ms early. */
const seconds = (ms: number) => (ms + 1) / 1000;

/** Told why a part of a file could not be read, and `null` once reading works again. */
export type OnFault = (error: unknown) => void;

/**
 * `original`: straight from a person, so it opens only when it plays like our own copies.
 * `parts`: a copy that is still being made.
 */
export async function openFile(
  url: string,
  onFault: OnFault,
  kind: "copy" | "original" | "parts" = "copy",
): Promise<SourceFile> {
  if ("VideoDecoder" in globalThis && "AudioDecoder" in globalThis) {
    const input = new Input({
      source: new UrlSource(url, {
        maxCacheSize: CACHE_BYTES,
        getRetryDelay: (tries) => (tries < 4 ? 2 ** tries / 4 : null),
      }),
      formats: ALL_FORMATS,
    });
    if (
      kind === "original" &&
      !((await input.canRead()) && (await playsAsIs(input, bytesOf(url))))
    ) {
      input.dispose();
      throw new UnplayableError();
    }
    const [video, audio] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
    const plays = async (track: InputVideoTrack | InputAudioTrack | null) =>
      !track || (await track.canDecode());
    if ((await plays(video)) && (await plays(audio))) {
      return new DecodedFile(input, video, audio, onFault, kind === "parts");
    }
    input.dispose();
  }
  // An element would load all of the sound at once, which is too much for a large original.
  if (kind !== "copy") throw new UnplayableError();
  return openInElement(url, onFault);
}

const bytesOf =
  (url: string): ReadBytes =>
  async (from, length) => {
    const headers = { range: `bytes=${from}-${from + length - 1}` };
    const response = await fetch(url, { headers });
    if (response.status !== 206) {
      await response.body?.cancel();
      throw new Error(`Part of a file did not load: ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  };

const pictureOf = (sample: VideoSample): Picture => ({
  image: sample.toCanvasImageSource(),
  width: sample.displayWidth,
  height: sample.displayHeight,
  // Previews of see-through videos are VP9 with transparency. The others are H.264.
  opaque: sample.hasAlpha === false,
});

interface Held {
  sample: VideoSample;
  from: number;
  to: number;
}
/** Enough to step back and forth without reading again. */
const MOST_HELD = 12;

class DecodedFile implements SourceFile {
  private readonly input: Input;
  private readonly video: VideoSampleSink | null;
  private readonly audio: AudioBufferSink | null;
  private readonly onFault: OnFault;
  private readonly growing: boolean;
  private pictures: Held[] = [];
  private closed = false;
  private readers = 0;

  constructor(
    input: Input,
    video: InputVideoTrack | null,
    audio: InputAudioTrack | null,
    onFault: OnFault,
    growing: boolean,
  ) {
    this.input = input;
    this.growing = growing;
    this.onFault = (error) => this.closed || onFault(error);
    this.video = video && new VideoSampleSink(video);
    this.audio = audio && new AudioBufferSink(audio);
  }

  get busy() {
    return this.readers > 0;
  }

  held(ms: number) {
    const at = seconds(ms);
    const found = this.pictures.find((p) => p.from <= at && at < p.to);
    return found ? pictureOf(found.sample) : null;
  }

  async load(ms: number) {
    const at = seconds(ms);
    if (!this.video || this.pictures.some((p) => p.from <= at && at < p.to)) return;
    this.readers++;
    const sample = await this.read(at).finally(() => this.readers--);
    if (!sample) return;
    if (this.closed) return sample.close();
    const { timestamp, duration } = sample;
    // The last picture stays on to the end of the file, and the first one covers what is before it.
    const to = Math.max(timestamp + duration, at + 0.001);
    this.pictures.push({ sample, from: Math.min(timestamp, at), to });
    if (this.pictures.length > MOST_HELD) this.pictures.shift()!.sample.close();
  }

  private async read(at: number): Promise<VideoSample | null> {
    try {
      let sample = await this.video!.getSample(at, { skipLiveWait: this.growing });
      if (!sample) for await (sample of this.video!.samples()) break;
      this.onFault(null);
      if (this.growing && sample && sample.timestamp + sample.duration <= at) {
        // The last picture so far. The one for this moment is not made yet.
        sample.close();
        return null;
      }
      return sample;
    } catch (error) {
      this.onFault(error);
      throw error;
    }
  }

  stream = (ms: number): Stream => {
    if (!this.video) return { at: nothing, ready: async () => {}, close() {} };
    this.readers++;
    return new DecodedStream(this.video, ms, this.onFault, () => this.readers--);
  };

  async *sound(ms: number) {
    if (!this.audio) return;
    this.readers++;
    try {
      for await (const { buffer, timestamp } of this.audio.buffers(ms / 1000)) {
        if (!this.video) this.onFault(null);
        yield { atMs: timestamp * 1000, buffer };
      }
    } catch (error) {
      this.onFault(error);
      throw error;
    } finally {
      this.readers--;
    }
  }

  close() {
    this.closed = true;
    for (const { sample } of this.pictures) sample.close();
    this.pictures = [];
    this.input.dispose();
  }
}

/** A promise that somebody else resolves. */
export function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const nothing = () => ({ picture: null, late: false });

/** Pictures decoded before they are needed. The decoder keeps a few more of its own. */
const AHEAD = 4;
/** When playing gets this far behind, skip ahead instead of catching up. */
const JUMP = 1;

export class DecodedStream implements Stream {
  private readonly sink: Pick<VideoSampleSink, "samples">;
  private current: VideoSample | null = null;
  /** `current` is still from before the last jump. */
  private old = true;
  private next: VideoSample[] = [];
  private from = 0;
  private asked = 0;
  private ended = false;
  failed = false;
  private closed = false;
  /** Goes up on every jump, so that reading from an older place knows to stop. */
  private reading = 0;
  private taken = signal();
  private arrived = signal();

  private readonly onFault: OnFault;
  private readonly onClose: () => void;

  constructor(
    sink: Pick<VideoSampleSink, "samples">,
    ms: number,
    onFault: OnFault,
    onClose: () => void,
  ) {
    this.sink = sink;
    this.onFault = onFault;
    this.onClose = onClose;
    void this.read(seconds(ms));
  }

  private async read(from: number) {
    const reading = ++this.reading;
    this.from = from;
    this.ended = false;
    this.failed = false;
    this.old = true;
    for (const sample of this.next) sample.close();
    this.next = [];
    try {
      for await (const sample of this.sink.samples(from)) {
        if (reading !== this.reading) return sample.close();
        // The first picture usually began a little before the place asked for.
        if (this.from === from) this.onFault(null);
        this.from = Math.min(this.from, sample.timestamp);
        this.next.push(sample);
        this.tell("arrived");
        while (this.next.length >= AHEAD && reading === this.reading) await this.taken.promise;
        if (reading !== this.reading) return;
      }
    } catch (error) {
      if (reading === this.reading && !this.closed) {
        this.failed = true;
        this.onFault(error);
      }
    }
    if (reading !== this.reading) return;
    this.ended = true;
    this.tell("arrived");
  }

  private tell(what: "taken" | "arrived") {
    this[what].resolve();
    this[what] = signal();
  }

  at(ms: number) {
    const at = seconds(ms);
    const newest = this.next.at(-1) ?? this.current;
    const behind = newest && !this.ended && at - newest.timestamp > JUMP;
    // An edit during playback can ask for something earlier, such as when a clip is slowed down.
    const back = this.asked - at > (this.current?.duration ?? 0);
    if (at < this.from || back || (behind && this.from + JUMP < at)) void this.read(at);
    this.asked = at;
    let took = false;
    while (this.next[0] && (this.next[0].timestamp <= at || this.old)) {
      this.current?.close();
      this.current = this.next.shift()!;
      this.old = false;
      took = true;
    }
    if (took) this.tell("taken");
    const { current } = this;
    if (!current) return { picture: null, late: !this.ended };
    const covers = !this.old && at < current.timestamp + current.duration;
    const late = !covers && !this.ended && this.next.length === 0;
    return { picture: pictureOf(current), late };
  }

  async ready(ms: number) {
    while (!this.closed && this.at(ms).late) await this.arrived.promise;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.onClose();
    this.reading++;
    this.tell("taken");
    this.tell("arrived");
    this.current?.close();
    for (const sample of this.next) sample.close();
    this.current = null;
    this.next = [];
  }
}
