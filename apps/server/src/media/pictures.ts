import { type Canvas, createCanvas, ImageData } from "@napi-rs/canvas";
import {
  type ClipOf,
  ColorAdjust,
  clipAt,
  type ProjectDoc,
  sourceFrameAt,
  sourceTimeMs,
  Transform,
} from "@picassio/core";
import { type Ctx, drawFrame, picturesAt } from "@picassio/render";
import { type Ffmpeg, FfmpegError, type Output } from "./ffmpeg.ts";
import type { SourceFile } from "./mix.ts";
import { decoder, drawable, type Size, steady, still } from "./picture.ts";

type PictureClip = ClipOf<"video"> | ClipOf<"image">;

/** Decoded pixels, put on a canvas only when they are drawn. */
class Picture {
  readonly pixels: Buffer;
  readonly size: Size;
  /** Lets the renderer skip the work that see-through pictures need. */
  readonly opaque: boolean;
  private readonly canvas: Canvas;
  private isDrawn = false;

  /** `canvas`: of this size, and free to draw on. */
  constructor(
    pixels: Buffer,
    size: Size,
    opaque: boolean,
    canvas = createCanvas(size.width, size.height),
  ) {
    this.pixels = pixels;
    this.size = size;
    this.opaque = opaque;
    this.canvas = canvas;
  }

  get image(): CanvasImageSource {
    if (!this.isDrawn) {
      const { width, height } = this.size;
      const { buffer, byteOffset, length } = this.pixels;
      const bytes = new Uint8ClampedArray(buffer as ArrayBuffer, byteOffset, length);
      this.canvas.getContext("2d").putImageData(new ImageData(bytes, width, height), 0, 0);
      this.isDrawn = true;
    }
    return this.canvas as unknown as CanvasImageSource;
  }
}

/** Reads one clip's frames in order. */
class FrameReader {
  current: Picture | null = null;
  private readonly output: Output;
  private readonly size: Size;
  private readonly opaque: boolean;
  /** One for all frames, because making and dropping large ones takes longer than drawing them. */
  private readonly canvas: Canvas;
  private readonly isKept: (n: number) => boolean;
  private next: number;
  private ended = false;

  /** `position`: where the first picture is, in source frames. `step`: source frames per output frame. */
  constructor(
    ffmpeg: Ffmpeg,
    { path, info }: SourceFile,
    size: Size,
    at: { position: number; step: number },
    signal: AbortSignal,
  ) {
    const video = info.video!;
    const first = Math.floor(at.position);
    const offset = at.position - first;
    const { step } = at;
    this.size = size;
    this.opaque = !video.transparent;
    this.canvas = createCanvas(size.width, size.height);
    this.next = first;
    // A fast clip skips frames. FFmpeg drops them by the same sum.
    this.isKept = (n) =>
      step <= 1 || offset + step * Math.ceil((n - first - offset) / step) < n - first + 1;
    const skip = step > 1 ? `,select='lt(${offset}+${step}*ceil((n-${offset})/${step}),n+1)'` : "";
    this.output = ffmpeg.open(
      // Starts at the keyframe before; `steady` then drops what comes too early.
      [
        "-copyts",
        "-start_at_zero",
        "-noaccurate_seek",
        "-ss",
        (first / video.fps).toFixed(6),
      ].concat(
        decoder(video),
        [
          "-i",
          path,
          "-map",
          `0:${video.index}`,
          "-vf",
          `${drawable(video, size)},${steady(video, first)}${skip}`,
        ],
        ["-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"],
      ),
      signal,
    );
  }

  /** Moves on to the frame that shows at `frame`. After the last one, that one stays. */
  async advance(frame: number) {
    while (!this.ended && this.next <= frame) {
      if (this.isKept(this.next)) {
        const bytes = this.size.width * this.size.height * 4;
        const pixels = await this.output.read(bytes);
        if (pixels?.length === bytes)
          this.current = new Picture(pixels, this.size, this.opaque, this.canvas);
        else this.ended = true;
      }
      this.next++;
    }
  }

  close = () => this.output.close();
}

/** Opens clips this long before they show, so that no frame waits for a file to open. */
const AHEAD_MS = 700;

/**
 * Draws the frames of a project one after another, for a video file. `render` has to be called with
 * rising times.
 */
export class FrameRenderer {
  private readonly readers = new Map<string, FrameReader>();
  private readonly images = new Map<string, Promise<Picture>>();
  private readonly canvas;
  private readonly ctx: Ctx;
  private readonly project;

  constructor(project: {
    ffmpeg: Ffmpeg;
    doc: ProjectDoc;
    files: Record<string, SourceFile>;
    size: Size;
    fps: number;
    signal: AbortSignal;
  }) {
    this.project = project;
    this.canvas = createCanvas(project.size.width, project.size.height);
    this.ctx = this.canvas.getContext("2d") as unknown as Ctx;
  }

  /**
   * The finished frame as RGBA pixels, on black where it is see-through. A frame that is only a
   * copy of a picture is not drawn, unless `always`.
   */
  async render(timeMs: number, always = false): Promise<Buffer> {
    const { doc } = this.project;
    const wanted = picturesAt(doc, timeMs);
    const pictures = await Promise.all(wanted.map((w) => this.load(w.clip, w.sourceMs)));
    await this.lookAhead(timeMs, new Set(wanted.map((w) => w.clip.id)));

    if (!always && wanted.length === 1 && this.isUntouched(wanted[0]!.clip, pictures[0]!, timeMs)) {
      return pictures[0]!.pixels;
    }
    const byClip = new Map(wanted.map((w, i) => [w.clip.id, pictures[i]!]));
    drawFrame(this.ctx, doc, timeMs, {
      picture: (clip) => {
        const picture = byClip.get(clip.id) ?? null;
        return picture && { image: picture.image, ...picture.size, opaque: picture.opaque };
      },
    });
    return this.canvas.data();
  }

  async png(timeMs: number): Promise<Buffer> {
    await this.render(timeMs, true);
    return this.canvas.encode("png");
  }

  async close() {
    await Promise.all([...this.readers.values()].map((r) => r.close()));
  }

  /** True when drawing would only copy the picture, pixel for pixel. */
  private isUntouched(clip: PictureClip, picture: Picture, timeMs: number): boolean {
    const { doc, size } = this.project;
    if (clip.type !== "video" || !picture.opaque) return false;
    if (picture.size.width !== size.width) return false;
    if (picture.size.height !== size.height) return false;
    if (clip.transitionIn && timeMs < clip.startMs + clip.transitionIn.durationMs) return false;
    const seen = doc.tracks.filter((t) => t.kind === "visual" && !t.hidden && clipAt(t, timeMs));
    const plain = Transform.parse({ fit: clip.transform.fit });
    return (
      seen.length === 1 &&
      JSON.stringify(Transform.parse(clip.transform)) === JSON.stringify(plain) &&
      Object.values(ColorAdjust.parse(clip.color)).every((v) => v === 0)
    );
  }

  private async load(clip: PictureClip, sourceMs: number): Promise<Picture> {
    if (clip.type === "image") return this.image(clip);
    const { fps } = this.file(clip).info.video!;
    const reader = this.readers.get(clip.id) ?? this.open(clip, sourceMs);
    await reader.advance(sourceFrameAt(sourceMs, fps));
    if (reader.current) return reader.current;
    // The picture ends before the place we started at. Go back until there is one to hold.
    await reader.close();
    for (const backMs of [500, 5000, 60_000, sourceMs]) {
      const earlier = this.open(clip, Math.max(0, sourceMs - backMs));
      await earlier.advance(sourceFrameAt(sourceMs, fps));
      if (earlier.current) return earlier.current;
      await earlier.close();
    }
    throw new FfmpegError(`"${clip.name || "A video"}" has no picture that can be read.`);
  }

  private open(clip: ClipOf<"video">, sourceMs: number): FrameReader {
    const { ffmpeg, signal } = this.project;
    const file = this.file(clip);
    const perMs = file.info.video!.fps / 1000;
    const at = {
      position: Math.max(0, (sourceMs + 1) * perMs),
      step: (clip.speed * perMs * 1000) / this.project.fps,
    };
    const reader = new FrameReader(ffmpeg, file, this.decodeSize(clip), at, signal);
    this.readers.set(clip.id, reader);
    return reader;
  }

  private file(clip: PictureClip): SourceFile {
    return this.project.files[clip.assetId]!;
  }

  private image(clip: ClipOf<"image">): Promise<Picture> {
    const { width, height } = this.decodeSize(clip);
    const key = `${clip.assetId} ${width}`;
    let picture = this.images.get(key);
    if (!picture) {
      picture = this.readImage(this.file(clip), { width, height });
      this.images.set(key, picture);
    }
    return picture;
  }

  private async readImage({ path, info }: SourceFile, size: Size): Promise<Picture> {
    const { ffmpeg, signal } = this.project;
    const video = info.video!;
    // A graphic can hold a video, whose colours need more care.
    const isVideo = info.kind === "video";
    const filters = isVideo
      ? drawable(video, size)
      : still(video, size, await ffmpeg.readsProfiles());
    const args = [
      ...(isVideo ? decoder(video) : []),
      ...["-i", path, "-map", `0:${video.index}`, "-frames:v", "1"],
      ...["-vf", filters, "-f", "rawvideo", "pipe:1"],
    ];
    const { stdout } = await ffmpeg.run(args, { signal });
    return new Picture(stdout, size, !video.transparent);
  }

  /**
   * The size it is drawn at, because resizing on the canvas is slow. A picture that is zoomed in
   * past the frame is not made larger than its file. Nothing is enlarged past four times the pixels
   * of the frame: a long thin picture that fills it would take gigabytes.
   */
  private decodeSize({ id, assetId, transform }: PictureClip): Size {
    const { doc, size, files } = this.project;
    const { width, height } = files[assetId]!.info.video!;
    const { crop, fit, keyframes } = transform;
    const across = (doc.canvas.width / width) * (1 / Math.max(0.05, 1 - crop.left - crop.right));
    const down = (doc.canvas.height / height) * (1 / Math.max(0.05, 1 - crop.top - crop.bottom));
    // Its graphic decides how an image inside it fits, and may fill the frame with it.
    const inGraphic = id.endsWith(`/${assetId}`);
    const fitted = fit === "cover" || inGraphic ? Math.max(across, down) : Math.min(across, down);
    const largest = Math.max(transform.scale, ...(keyframes.scale ?? []).map((k) => k.value));
    const output = size.width / doc.canvas.width;
    const most = Math.max(1, Math.sqrt((4 * size.width * size.height) / (width * height)));
    const scale = Math.min(Math.max(1, fitted * output), fitted * largest * output, most);
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
  }

  /** Opens the clips that show soon and closes the ones that are over. */
  private async lookAhead(timeMs: number, showing: Set<string>) {
    const { doc, fps } = this.project;
    for (const { clip } of picturesAt(doc, timeMs + AHEAD_MS)) {
      if (clip.type === "image") {
        this.image(clip).catch(() => {});
      } else if (!showing.has(clip.id) && !this.readers.has(clip.id)) {
        const firstMs = (Math.ceil(((clip.startMs - 0.5) * fps) / 1000) * 1000) / fps;
        this.open(clip, sourceTimeMs(clip, Math.max(firstMs, timeMs)));
      }
      showing.add(clip.id);
    }
    for (const [id, reader] of this.readers) {
      if (showing.has(id)) continue;
      this.readers.delete(id);
      await reader.close();
    }
  }
}
