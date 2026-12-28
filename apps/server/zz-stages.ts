// node zz-stages.ts <film> <seconds>: processor and clock time of each stage of one render thread
import { readFileSync } from "node:fs";
import { ProjectDoc, Track, Clip, AssetRef } from "@picassio/core";
import { drawFrame } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { createCanvas } from "@napi-rs/canvas";
import { Ffmpeg } from "./src/media/ffmpeg.ts";
import { FrameRenderer } from "./src/media/pictures.ts";
import { ExportSettings, pictureEncoder } from "./src/media/export-settings.ts";
import { emptyProject } from "./zz-doc.ts";
const [film, secs] = [process.argv[2]!, Number(process.argv[3] ?? 10)];
const ffmpeg = new Ffmpeg({ FFMPEG_PATH: process.env.FFMPEG_PATH ?? "ffmpeg", FFPROBE_PATH: process.env.FFPROBE_PATH ?? "ffprobe" });
const info = await ffmpeg.probe(film);
const { doc, files } = emptyProject(film, info, secs, true);
const plain = emptyProject(film, info, secs, false);
const size = { width: 1920, height: 1080 }, fps = 30, n = secs * fps;
const signal = new AbortController().signal;
registerFonts();
const tick = () => { const f = readFileSync("/proc/self/stat", "utf8").split(") ")[1]!.split(" "); return { self: (Number(f[11]) + Number(f[12])) * 10, kids: (Number(f[13]) + Number(f[14])) * 10 }; };
async function stage(name: string, run: () => Promise<unknown>) {
  const a = tick(), t = performance.now(); await run(); const w = performance.now() - t, b = tick();
  console.log(name.padEnd(46), `wall ${(w / n).toFixed(1)}`, `node cpu ${((b.self - a.self) / n).toFixed(1)}`, `ffmpeg cpu ${((b.kids - a.kids) / n).toFixed(1)}`, "ms per frame");
}
const encoder = pictureEncoder(ExportSettings.parse({ format: "mp4" }), { fps, size }, 3);
const raw = ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", "1920x1080", "-r", "30", "-i", "pipe:0"];
const out = process.env.OUT ?? "/dev/shm/zz-out.mp4";
const feed = (next: (i: number) => Promise<Buffer> | Buffer) => async (stdin: any) => {
  let written: Promise<void> = Promise.resolve();
  for (let i = 0; i < n; i++) { const p = await next(i); await written; written = new Promise((r, j) => stdin.write(p, (e: any) => e ? j(e) : r())); }
  await written; stdin.end();
};
const renderer = (d = doc) => new FrameRenderer({ ffmpeg, doc: d, files, size, fps, signal });
await stage("decode alone", () => ffmpeg.run(["-t", String(secs), "-i", film, "-map", "0:v", "-f", "null", "-"]));
await stage("decode and turn into RGBA, dropped", () => ffmpeg.run(["-t", String(secs), "-i", film, "-map", "0:v", "-vf", "scale=1920:1080:flags=bicubic+accurate_rnd+full_chroma_int,setsar=1,format=gbrp,format=rgba", "-f", "null", "-"]));
await stage("decode and read in Node, nothing drawn", async () => { const r = renderer(plain.doc); for (let i = 0; i < n; i++) await r.render(i * 1000 / fps); await r.close(); });
const kept: Buffer[] = [];
await stage("decode, read, draw captions", async () => { const r = renderer(); for (let i = 0; i < n; i++) { const p = await r.render(i * 1000 / fps); if (i % 10 === 0 && kept.length < 30) kept.push(Buffer.from(p)); } await r.close(); });
{
  const canvas = createCanvas(1920, 1080), ctx = canvas.getContext("2d") as any; const src = createCanvas(1920, 1080); src.getContext("2d").fillRect(0, 0, 1920, 1080);
  await stage("draw alone, from a ready picture", async () => { for (let i = 0; i < n; i++) { drawFrame(ctx, doc, i * 1000 / fps, { picture: () => ({ image: src as any, ...size, opaque: true }) }); canvas.data(); } });
}
await stage("RGBA to a program that throws it away", () => ffmpeg.run([...raw, "-c", "copy", "-f", "null", "-"], { write: feed((i) => kept[i % kept.length]!) }));
await stage("encode from RGBA (kept frames, more movement)", () => ffmpeg.run([...raw, ...encoder, out], { write: feed((i) => kept[Math.floor(i / 10) % kept.length]!) }));
await stage("everything, captions", async () => { const r = renderer(); await ffmpeg.run([...raw, ...encoder, out], { write: feed((i) => r.render(i * 1000 / fps)) }); await r.close(); });
await stage("everything, no captions", async () => { const r = renderer(plain.doc); await ffmpeg.run([...raw, ...encoder, out], { write: feed((i) => r.render(i * 1000 / fps)) }); await r.close(); });
