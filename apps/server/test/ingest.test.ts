import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, stat } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { PEAKS_PER_SECOND, stripLayout } from "@picassio/core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { jobs as jobTable } from "../src/db/schema.ts";
import { guardInputs } from "../src/media/ffmpeg.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let dir: string;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  dir = await mkdtemp(join(server.services.config.DATA_DIR, "made-"));
  registerMediaJobs(server.services);
  await server.services.jobs.start(3);
});
afterAll(() => server.close());

/** Makes a file with FFmpeg. "V" is a moving test picture and "A" a tone that is on every other second. */
async function make(name: string, ...args: string[]) {
  const path = join(dir, name);
  const inputs: Record<string, string[]> = {
    V: ["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=3"],
    A: ["-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*440*t)*lt(mod(t,2),1)':s=48000:d=3"],
  };
  await server.services.ffmpeg.run([...args.flatMap((a) => inputs[a] ?? [a]), path]);
  return path;
}

/** Hands a file to the worker, as the end of an upload does, and waits for the job to end. */
async function ingest(path: string, mime: string, kind: "video" | "image" | "audio" = "video") {
  const { assets, config, jobs } = server.services;
  const upload = join(config.DATA_DIR, `up-${crypto.randomUUID()}`);
  copyFileSync(path, upload);
  const { size } = await stat(path);
  const made = await assets.create({
    ownerId: ana.userId,
    kind,
    name: "file",
    status: "uploading",
    source: "upload",
    mime,
    sizeBytes: size,
  });
  await assets.ingest(made, upload);
  const [row] = await server.services.database.db
    .select({ id: jobTable.id })
    .from(jobTable)
    .where(sql`${jobTable.payload}->>'assetId' = ${made.id}`);
  await until(async () => {
    const job = await jobs.get(row!.id, ana.userId);
    return job.finishedAt;
  }, 40_000);
  const asset = await assets.get(made.id, ana.userId);
  expect(existsSync(upload)).toBe(false);
  const stored = (name: keyof typeof asset.files) =>
    join(config.DATA_DIR, "files", asset.files[name]!);
  return { ...asset, stored };
}

const near = (value: number | null, wanted: number, slack: number) =>
  expect(Math.abs((value ?? Number.NaN) - wanted), `${value} vs ${wanted}`).toBeLessThanOrEqual(
    slack,
  );

test("an ordinary video gets every preview", async () => {
  const { ffmpeg, storage } = server.services;
  const asset = await ingest(
    await make("plain.mp4", "V", "A", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest"),
    "video/mp4",
  );
  expect(asset).toMatchObject({ status: "ready", kind: "video", width: 640, height: 360, fps: 30 });
  expect(asset.hasAudio).toBe(true);
  near(asset.durationMs, 3000, 40);
  expect(Object.keys(asset.files).sort()).toEqual(["original", "peaks", "proxy", "strip", "thumb"]);

  const proxy = await ffmpeg.probe(asset.stored("proxy"));
  expect(proxy.video).toMatchObject({ codec: "h264", width: 640, height: 360, rate: "30/1" });
  near(proxy.durationMs, 3000, 40);
  const head = await storage.read(asset.files.proxy!, { start: 0, end: 4000 }).toArray();
  expect(Buffer.concat(head).includes("moov")).toBe(true);

  const { tiles, tileWidth, tileHeight } = stripLayout(asset as never);
  expect((await ffmpeg.probe(asset.stored("strip"))).video).toMatchObject({
    width: tiles * tileWidth,
    height: tileHeight,
  });

  const peaks = Buffer.concat(await storage.read(asset.files.peaks!).toArray());
  near(peaks.length, 3 * PEAKS_PER_SECOND, 3);
  near(peaks[50]!, 128, 6);
  expect(peaks[150]).toBeLessThan(3);
}, 60_000);

test("colours survive: a red picture is as red in the preview, thumbnail, and strip", async () => {
  // Coded the old way, as small pictures are, and not labelled.
  const red = await make(
    "red.mp4",
    ...[
      "-f",
      "lavfi",
      "-i",
      "color=0xc83232:s=640x360:r=30:d=1",
      "-vf",
      "format=gbrp,scale=out_color_matrix=bt601,format=yuv420p",
    ],
  );
  const asset = await ingest(red, "video/mp4");
  for (const file of ["proxy", "thumb", "strip"] as const) {
    const { stdout } = await server.services.ffmpeg.run(
      ["-i", asset.stored(file), "-frames:v", "1", "-vf", "scale=1:1,format=rgb24"].concat([
        "-f",
        "rawvideo",
        "pipe:1",
      ]),
    );
    for (const [i, value] of [200, 50, 50].entries()) near(stdout[i]!, value, 6);
  }
}, 60_000);

test("a phone video: turned, HEVC, uneven frame rate, HDR", async () => {
  const flat = await make(
    "flat.mov",
    ...["V", "-vf", "select='not(eq(mod(n,7),3))',scale=1920:1080,format=yuv420p10le"],
    ...["-fps_mode", "vfr", "-c:v", "libx265", "-preset", "ultrafast", "-tag:v", "hvc1"],
    ...[
      "-x265-params",
      "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc",
    ],
    ...["-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc"],
  );
  const phone = await make("phone.mov", "-display_rotation", "90", "-i", flat, "-c", "copy");
  const asset = await ingest(phone, "video/quicktime");
  expect(asset).toMatchObject({ status: "ready", width: 1080, height: 1920, hasAudio: false });
  const proxy = await server.services.ffmpeg.probe(asset.stored("proxy"));
  expect(proxy.video).toMatchObject({ codec: "h264", width: 720, height: 1280, hdr: false });
  expect(proxy.video!.fps).toBe(asset.fps);
  near(proxy.durationMs, 3000, 70);
}, 60_000);

test("sound files, with and without a cover", async () => {
  const cover = await make("cover.png", "V", "-frames:v", "1");
  const song = await make(
    "song.mp3",
    ...["-i", cover, "A", "-map", "1:a", "-map", "0:v", "-c:v", "mjpeg"],
    ...["-disposition:v", "attached_pic"],
  );
  const asset = await ingest(song, "audio/mpeg", "audio");
  expect(asset).toMatchObject({ status: "ready", kind: "audio", width: null, hasAudio: true });
  near(asset.durationMs, 3000, 60);
  expect(Object.keys(asset.files).sort()).toEqual(["original", "peaks", "proxy", "thumb"]);

  // A recording with only sound, sent as a video.
  const memo = await ingest(await make("memo.mp4", "A"), "video/mp4");
  expect(memo).toMatchObject({ status: "ready", kind: "audio", mime: "audio/mp4" });
  expect(memo.files.thumb).toBeUndefined();
}, 60_000);

test("pictures, and a GIF that moves", async () => {
  const png = await make(
    "logo.png",
    "V",
    "-vf",
    "format=rgba,colorchannelmixer=aa=0",
    "-frames:v",
    "1",
  );
  const image = await ingest(png, "image/png", "image");
  expect(image).toMatchObject({ status: "ready", kind: "image", width: 640, durationMs: null });
  expect(Object.keys(image.files).sort()).toEqual(["original", "thumb"]);
  const { stdout } = await server.services.ffmpeg.run([
    "-i",
    image.stored("thumb"),
    "-vf",
    "scale=1:1,format=gray",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  expect(stdout[0]).toBeGreaterThan(250);

  const webp = await make("a.webp", "V", "-frames:v", "1");
  expect(await ingest(webp, "image/webp", "image")).toMatchObject({ kind: "image", height: 360 });
  const avif = await make("a.avif", "V", "-frames:v", "1", "-c:v", "libaom-av1", "-cpu-used", "8");
  expect(await ingest(avif, "image/avif", "image")).toMatchObject({ kind: "image", height: 360 });

  const gif = await make("moving.gif", "V", "-vf", "fps=10,scale=320:-2");
  const moving = await ingest(gif, "image/gif", "image");
  expect(moving).toMatchObject({ status: "ready", kind: "video", mime: "image/gif", fps: 10 });
  near(moving.durationMs, 3000, 110);
  const still = await make("still.gif", "V", "-frames:v", "1");
  expect(await ingest(still, "image/gif", "image")).toMatchObject({ kind: "image" });
}, 60_000);

test("odd but valid files", async () => {
  const one = await make("one.mp4", "V", "-frames:v", "1", "-pix_fmt", "yuv420p");
  const short = await ingest(one, "video/mp4");
  expect(short.status).toBe("ready");
  expect(short.files.strip).toBeDefined();
  near(short.durationMs, 33, 2);

  // A browser recording has no stated length.
  const live = await make(
    "live.webm",
    ...["V", "A", "-c:v", "libvpx", "-deadline", "realtime", "-c:a", "libopus", "-live", "1"],
  );
  const recorded = await ingest(live, "video/webm");
  expect(recorded).toMatchObject({ status: "ready", mime: "video/webm" });
  near(recorded.durationMs, 3000, 60);

  // One picture an hour would become millions of frames.
  const sparse = await make("sparse.mkv", "V", "-vf", "setpts=N*3600/TB", "-frames:v", "20");
  expect((await ingest(sparse, "video/x-matroska")).error).toMatch(/longer than 6 hours/);

  // Sound that starts late stays late.
  const late = await make("late.mp4", "V", "-itsoffset", "1", "A", "-pix_fmt", "yuv420p");
  const shifted = await ingest(late, "video/mp4");
  const silence = await server.services.ffmpeg.detectSilence(shifted.stored("proxy"));
  near(silence[0]!.startMs, 0, 5);
  near(silence[0]!.endMs, 1000, 30);
}, 60_000);

test("files that cannot work say so", async () => {
  const good = await make("good.mp4", "V", "-pix_fmt", "yuv420p");
  const cut = join(dir, "cut.mp4");
  copyFileSync(good, cut);
  truncateSync(cut, 60_000);
  const text = join(dir, "text.mp4");
  writeFileSync(text, "this is not a video at all\n".repeat(200));
  const playlist = join(dir, "list.mp4");
  writeFileSync(playlist, `ffconcat version 1.0\nfile ${good}\n`);
  const hls = join(dir, "hls.mp4");
  writeFileSync(hls, "#EXTM3U\n#EXTINF:10,\nhttp://127.0.0.1:1/x.ts\n#EXT-X-ENDLIST\n");
  const empty = join(dir, "blank.png");
  writeFileSync(empty, Buffer.alloc(3000));

  const svg = join(dir, "drawing.png");
  writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg"><image href="/etc/passwd"/></svg>');
  // A few bytes that claim 900 megapixels.
  const bomb = join(dir, "bomb.png");
  const still = readFileSync(await make("small.png", "V", "-frames:v", "1"));
  still.writeUInt32BE(30_000, 16);
  still.writeUInt32BE(30_000, 20);
  still.writeUInt32BE(crc32(still.subarray(12, 29)), 29);
  writeFileSync(bomb, still);

  expect((await ingest(cut, "video/mp4")).error).toMatch(/damaged or incomplete/);
  expect((await ingest(bomb, "image/png", "image")).error).toMatch(/over 120 megapixels/);
  for (const path of [text, playlist, hls, svg, empty]) {
    const asset = await ingest(path, "video/mp4");
    expect([asset.status, asset.files]).toEqual(["failed", {}]);
    expect(asset.error).toMatch(/not a video, picture, or sound file/);
  }
  expect(readdirSync(join(server.services.config.DATA_DIR, "work"))).toEqual([]);
}, 60_000);

test("listening and looking helpers", async () => {
  const { ffmpeg } = server.services;
  const film = await make(
    "film.mp4",
    ...["-f", "lavfi", "-i", "color=red:s=320x180:r=30:d=2"],
    ...["-f", "lavfi", "-i", "testsrc=s=320x180:r=30:d=2"],
    ...["-f", "lavfi", "-i", "sine=1000:d=4", "-filter_complex"],
    ...["[0][1]concat=n=2:v=1[v];[2]volume='if(between(t,1,2),0,1)':eval=frame[a]"],
    ...["-map", "[v]", "-map", "[a]", "-pix_fmt", "yuv420p"],
  );
  expect(await ffmpeg.detectShots(film)).toEqual([2000]);
  const [quiet] = await ffmpeg.detectSilence(film);
  near(quiet!.startMs, 1000, 30);
  near(quiet!.endMs, 2000, 30);
  const frames = await ffmpeg.sampleFrames(film, { timesMs: [500, 3000], width: 160 });
  expect(frames.map((f) => f.subarray(0, 2).toString("hex"))).toEqual(["ffd8", "ffd8"]);
  const wav = join(dir, "speech.wav");
  await ffmpeg.extractAudio(film, {
    to: wav,
    rate: 16_000,
    channels: 1,
    startMs: 500,
    durationMs: 1000,
  });
  const probed = await ffmpeg.probe(wav);
  expect(probed.audio).toMatchObject({ sampleRate: 16_000, channels: 1 });
  near(probed.durationMs, 1000, 5);
  const { lufs, truePeakDb } = await ffmpeg.loudness(film);
  near(lufs, -21, 2);
  near(truePeakDb, -18, 1);
  const hush = await make("hush.wav", "-f", "lavfi", "-i", "anullsrc=d=2");
  expect((await ffmpeg.loudness(hush)).lufs).toBe(Number.NEGATIVE_INFINITY);
}, 60_000);

test("FFmpeg stops at once when cancelled, or when it takes too long", async () => {
  const { ffmpeg } = server.services;
  const endless = ["-re", "-f", "lavfi", "-i", "testsrc", "-f", "null", "-"];
  const controller = new AbortController();
  let reported = 0;
  const run = ffmpeg.run(endless, {
    signal: controller.signal,
    onProgress: (ms) => {
      reported = ms;
      controller.abort("cancelled");
    },
  });
  await expect(run).rejects.toBe("cancelled");
  expect(reported).toBeGreaterThan(0);
  await expect(ffmpeg.run(endless, { timeoutMs: 300 })).rejects.toThrow(/stopped after/);
});

test("every input is limited to local files", () => {
  const guarded = guardInputs([
    "-ss",
    "1",
    "-i",
    "a",
    "-f",
    "rawvideo",
    "-i",
    "pipe:0",
    "-f",
    "mp4",
    "b",
  ]);
  expect(guarded.filter((a) => a === "file,pipe")).toHaveLength(2);
  expect(guarded.filter((a) => a === "-format_whitelist")).toHaveLength(1);
});
