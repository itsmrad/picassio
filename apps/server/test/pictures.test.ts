import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ClipInput, ProjectDoc } from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { installed } from "../src/env.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { FrameRenderer } from "../src/media/pictures.ts";

const ffmpeg = new Ffmpeg({
  FFMPEG_PATH: process.env.FFMPEG_PATH ?? installed("ffmpeg"),
  FFPROBE_PATH: process.env.FFPROBE_PATH ?? installed("ffprobe"),
});
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "picassio-test-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Draws the first frame of a clip that shows a file made with these arguments. */
async function draw(name: string, make: string[], clip: object, [width, height]: number[]) {
  const path = join(dir, name);
  await ffmpeg.run(["-f", "lavfi", "-i", ...make, path]);
  const info = await ffmpeg.probe(path);
  const { width: w, height: h } = info.video!;
  const file = { id: "file", kind: info.kind, name, width: w, height: h };
  const doc = ProjectDoc.parse({
    schema: 1,
    canvas: { width, height, fps: 30, background: "#0000ff" },
    assets: { file: { ...file, durationMs: info.durationMs || null, hasAudio: false } },
    tracks: [
      {
        ...{ id: "track", kind: "visual", role: "main", name: "Main" },
        clips: [{ id: "clip", startMs: 0, durationMs: 1000, ...clip } as ClipInput],
      },
    ],
    markers: [],
    audio: { masterGainDb: 0, ducking: {} },
  });
  const renderer = new FrameRenderer({
    ...{ ffmpeg, doc, files: { file: { path, info } }, fps: 30 },
    ...{ size: { width: width!, height: height! }, signal: new AbortController().signal },
  });
  try {
    const pixels = await renderer.render(500, true);
    return (x: number, y: number) => {
      const at = (Math.floor(y * height!) * width! + Math.floor(x * width!)) * 4;
      return [...pixels.subarray(at, at + 3)];
    };
  } finally {
    await renderer.close();
  }
}

const near = (found: number[], wanted: number[]) =>
  expect(Math.max(...found.map((v, i) => Math.abs(v - wanted[i]!))), `${found}`).toBeLessThan(12);

test("a long thin picture can fill the frame", async () => {
  // Its left half is red and its right half green. Filling this frame makes it 192,000 pixels wide.
  const line = "color=red:s=3000x30,drawbox=x=1500:w=1500:h=30:color=lime:t=fill,format=rgb24";
  const clip = { type: "image", assetId: "file", transform: { fit: "cover" } };
  const at = await draw("line.png", [line, "-frames:v", "1"], clip, [1080, 1920]);
  near(at(0.25, 0.5), [255, 0, 0]);
  near(at(0.75, 0.5), [0, 255, 0]);
});

test("a see-through video inside a graphic stays see-through", async () => {
  // Red on the right. The left is see-through, with green hidden in it.
  const half = "color=red:s=320x180:r=30:d=1,format=rgba,geq=r='255*gt(X,159)':g='255*lt(X,160)'";
  const webm = ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-b:v", "1M"];
  const make = [`${half}:b=0:a='255*gt(X,159)'`, ...webm, "-deadline", "realtime"];
  const content = { image: "file" };
  const graphic = { template: "photo", theme: "signal", variant: "full", content };
  const at = await draw("half.webm", make, { type: "graphic", graphic }, [640, 360]);
  near(at(0.9, 0.3), [255, 0, 0]);
  const [red, green] = at(0.1, 0.3);
  expect(green! - red!, `${at(0.1, 0.3)}`).toBeLessThan(60);
});
