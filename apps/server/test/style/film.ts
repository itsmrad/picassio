import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createCanvas, type Canvas as NodeCanvas } from "@napi-rs/canvas";
import { clipEnd, type ProjectDoc, projectDurationMs } from "@picassio/core";
import { type Ctx, clipGain, drawFrame, picturesAt } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { Ffmpeg } from "../../src/media/ffmpeg.ts";
import { round } from "../../src/style/measure/numbers.ts";
import { FFMPEG, FFPROBE } from "./references.ts";

const meter = new Ffmpeg({ FFMPEG_PATH: FFMPEG, FFPROBE_PATH: FFPROBE });

/** Makes a small video of a project with the real renderer, so that the analyser can watch it. */

const CHUNK_MS = 2000;
const RATE = 24_000;

export async function film(
  doc: ProjectDoc,
  files: Map<string, string>,
  path: string,
  height = 360,
): Promise<string> {
  registerFonts();
  const { fps } = doc.canvas;
  const size = {
    width: Math.round((height * doc.canvas.width) / doc.canvas.height / 2) * 2,
    height,
  };
  const totalMs = projectDurationMs(doc);
  const wav = `${path}.wav`;
  await writeFile(wav, await mix(doc, files, totalMs));
  // Exports bring the sound to this level, whatever the style.
  const { lufs } = await meter.loudness(wav);
  const lift = Number.isFinite(lufs) ? round(-14 - lufs) : 0;
  const { child, closed } = run([
    ...["-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${size.width}x${size.height}`],
    ...["-r", String(fps), "-i", "pipe:0", "-i", wav, "-c:v", "libx264", "-preset", "veryfast"],
    ...["-crf", "18", "-pix_fmt", "yuv420p", "-af", `volume=${lift}dB,alimiter=0.84:level=false`],
    ...["-c:a", "aac", "-b:a", "160k", "-shortest", path],
  ]);
  const canvas = createCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  const pictures = new Pictures(doc, files, height);
  for (let i = 0; i < Math.floor((totalMs * fps) / 1000); i++) {
    const timeMs = (i * 1000) / fps;
    for (const { clip, sourceMs } of picturesAt(doc, timeMs)) {
      if (clip.type === "video") await pictures.load(clip.assetId, sourceMs);
    }
    drawFrame(ctx as unknown as Ctx, doc, timeMs, {
      picture: (clip, sourceMs) => pictures.at(clip.assetId, sourceMs),
    });
    const frame = Buffer.from(ctx.getImageData(0, 0, size.width, size.height).data.buffer);
    if (!child.stdin.write(frame)) await new Promise((r) => child.stdin.once("drain", r));
  }
  child.stdin.end();
  await closed;
  return path;
}

function run(args: string[]) {
  const child = spawn(FFMPEG, ["-v", "error", ...args], { stdio: ["pipe", "pipe", "inherit"] });
  const chunks: Buffer[] = [];
  child.stdout.on("data", (data) => chunks.push(data));
  const closed = new Promise<Buffer>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code ? reject(new Error(`ffmpeg ${code}`)) : resolve(Buffer.concat(chunks)),
    );
  });
  return { child, closed };
}

/** Decodes two seconds at a time and forgets the oldest. */
class Pictures {
  private readonly chunks = new Map<string, NodeCanvas[]>();
  private readonly doc: ProjectDoc;
  private readonly files: Map<string, string>;
  private readonly height: number;

  constructor(doc: ProjectDoc, files: Map<string, string>, height: number) {
    this.doc = doc;
    this.files = files;
    this.height = height;
  }

  async load(assetId: string, ms: number) {
    const chunk = Math.floor(ms / CHUNK_MS);
    const key = `${assetId}:${chunk}`;
    if (this.chunks.has(key)) return;
    const { fps } = this.doc.canvas;
    const { width, height } = this.sizeOf(assetId);
    const { child, closed } = run([
      ...["-ss", String((chunk * CHUNK_MS) / 1000), "-i", this.files.get(assetId)!],
      ...["-t", String(CHUNK_MS / 1000), "-r", String(fps), "-s", `${width}x${height}`],
      ...["-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"],
    ]);
    child.stdin.end();
    const bytes = await closed;
    const each = width * height * 4;
    const frames = Array.from({ length: Math.floor(bytes.length / each) }, (_, i) => {
      const canvas = createCanvas(width, height);
      const ctx = canvas.getContext("2d");
      const image = ctx.createImageData(width, height);
      image.data.set(bytes.subarray(i * each, (i + 1) * each));
      ctx.putImageData(image, 0, 0);
      return canvas;
    });
    this.chunks.set(key, frames);
    if (this.chunks.size > 6) this.chunks.delete(this.chunks.keys().next().value!);
  }

  at(assetId: string, ms: number) {
    const chunk = Math.floor(ms / CHUNK_MS);
    const frames = this.chunks.get(`${assetId}:${chunk}`);
    if (!frames?.length) return null;
    const index = Math.floor(((ms - chunk * CHUNK_MS) * this.doc.canvas.fps) / 1000 + 0.01);
    const image = frames[Math.min(frames.length - 1, index)]!;
    return { image: image as unknown as CanvasImageSource, ...this.sizeOf(assetId) };
  }

  private sizeOf(assetId: string) {
    const { width, height } = this.doc.assets[assetId]!;
    return { height: this.height, width: Math.round((this.height * width!) / height! / 2) * 2 };
  }
}

async function mix(doc: ProjectDoc, files: Map<string, string>, totalMs: number) {
  const out = new Float32Array(Math.ceil((totalMs / 1000) * RATE));
  const sounds = new Map<string, Float32Array>();
  const step = RATE / 100;
  for (const clip of doc.tracks.flatMap((t) => t.clips)) {
    if (clip.type !== "audio" && clip.type !== "video") continue;
    if (!doc.assets[clip.assetId]?.hasAudio) continue;
    let sound = sounds.get(clip.assetId);
    if (!sound) {
      const { child, closed } = run([
        ...["-i", files.get(clip.assetId)!, "-vn", "-ac", "1", "-ar", String(RATE)],
        ...["-f", "f32le", "pipe:1"],
      ]);
      child.stdin.end();
      sound = new Float32Array(new Uint8Array(await closed).buffer);
      sounds.set(clip.assetId, sound);
    }
    const from = Math.round((clip.startMs / 1000) * RATE);
    const to = Math.min(out.length, Math.round((clipEnd(clip) / 1000) * RATE));
    const source = Math.round((clip.inMs / 1000) * RATE);
    let gain = 0;
    for (let i = from; i < to; i++) {
      if ((i - from) % step === 0) gain = clipGain(doc, clip, (i / RATE) * 1000);
      out[i]! += (sound[source + i - from] ?? 0) * gain;
    }
  }
  const data = Buffer.alloc(44 + out.length * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + out.length * 2, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(out.length * 2, 40);
  out.forEach((v, i) => {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  });
  return data;
}
