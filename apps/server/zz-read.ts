// what reading and passing on RGBA frames costs, by way
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createCanvas, ImageData } from "@napi-rs/canvas";
import { Ffmpeg } from "./src/media/ffmpeg.ts";
const FF = process.env.FFMPEG_PATH!; const ffmpeg = new Ffmpeg({ FFMPEG_PATH: FF, FFPROBE_PATH: process.env.FFPROBE_PATH! });
const n = 300, bytes = 1920 * 1080 * 4;
const src = ["-f", "lavfi", "-i", "color=red:s=1920x1080:r=30:d=10", "-vf", "format=rgba,loop=-1:1", "-frames:v", String(n), "-f", "rawvideo", "pipe:1"];
const tick = () => { const f = readFileSync("/proc/self/stat", "utf8").split(") ")[1]!.split(" "); return [Number(f[11]) * 10, Number(f[12]) * 10]; };
async function stage(name: string, run: () => Promise<unknown>) { const a = tick(), t = performance.now(); await run(); const w = performance.now() - t, b = tick(); console.log(name.padEnd(46), `wall ${(w / n).toFixed(1)}`, `node cpu user ${((b[0]! - a[0]!) / n).toFixed(1)} system ${((b[1]! - a[1]!) / n).toFixed(1)}`, "ms per frame"); }
for (let k = 0; k < 2; k++) {
  await stage("read as today", async () => { const o = ffmpeg.open(src, new AbortController().signal); let c = 0; while (await o.read(bytes)) c++; await o.close(); if (c !== n) console.log("frames", c); });
  await stage("chunks copied into two standing buffers", async () => {
    const c = spawn(FF, ["-v", "error", ...src], { stdio: ["ignore", "pipe", "inherit"] }); const two = [Buffer.allocUnsafeSlow(bytes), Buffer.allocUnsafeSlow(bytes)]; let i = 0, at = 0;
    for await (const chunk of c.stdout) { let from = 0; while (from < chunk.length) { const got = chunk.copy(two[i % 2]!, at, from); from += got; at += got; if (at === bytes) { i++; at = 0; } } }
  });
  await stage("chunks dropped", async () => { const c = spawn(FF, ["-v", "error", ...src], { stdio: ["ignore", "pipe", "inherit"] }); for await (const _ of c.stdout); });
  const canvas = createCanvas(1920, 1080), ctx = canvas.getContext("2d"), frame = Buffer.alloc(bytes, 200);
  await stage("putImageData", async () => { for (let i = 0; i < n; i++) ctx.putImageData(new ImageData(new Uint8ClampedArray(frame.buffer as ArrayBuffer, frame.byteOffset, bytes), 1920, 1080), 0, 0); });
  await stage("canvas.data()", async () => { for (let i = 0; i < n; i++) { ctx.fillRect(0, 0, 1, 1); canvas.data(); } });
  const to = createCanvas(1920, 1080), tctx = to.getContext("2d");
  await stage("drawImage of a full canvas", async () => { for (let i = 0; i < n; i++) { ctx.fillRect(i % 9, 0, 1, 1); tctx.drawImage(canvas, 0, 0); to.data(); } });
}
const once = async (name: string, args: string[]) => { const t = performance.now(); const a = readFileSync("/proc/self/stat", "utf8").split(") ")[1]!.split(" "); await ffmpeg.run(args); const b = readFileSync("/proc/self/stat", "utf8").split(") ")[1]!.split(" "); const cpu = (Number(b[13]) + Number(b[14]) - Number(a[13]) - Number(a[14])) * 10; console.log(name.padEnd(46), `wall ${((performance.now() - t) / 600).toFixed(1)}`, `ffmpeg cpu ${(cpu / 600).toFixed(1)}`, "ms per frame"); };
const f = process.argv[2]!, cut = ["-i", f, "-frames:v", "600", "-an"];
const back = "scale=out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p";
await once("decode", [...cut, "-f", "null", "-"]);
await once("decode, RGBA", [...cut, "-vf", "scale=flags=bicubic+accurate_rnd+full_chroma_int,format=gbrp,format=rgba", "-f", "null", "-"]);
await once("decode, RGBA, back to YUV", [...cut, "-vf", `scale=flags=bicubic+accurate_rnd+full_chroma_int,format=gbrp,format=rgba,${back}`, "-f", "null", "-"]);
for (const p of ["veryfast", "superfast", "ultrafast"]) await once(`decode and encode, ${p}, no RGBA`, [...cut, "-c:v", "libx264", "-preset", p, "-crf", "19", "-threads", "4", "-f", "null", "-"]);
