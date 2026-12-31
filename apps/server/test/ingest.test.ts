import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32 } from "node:zlib";
import { PEAKS_PER_SECOND, stripLayout } from "@picassio/core";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { openDatabase } from "../src/db/client.ts";
import { jobs as jobTable } from "../src/db/schema.ts";
import { Ffmpeg, FfmpegError, guardInputs } from "../src/media/ffmpeg.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { fillPlaces, testServer, until } from "./helpers.ts";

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
async function ingest(
  path: string,
  mime: string,
  kind: "video" | "image" | "audio" = "video",
  projectId: string | null = null,
) {
  const { assets, config, jobs } = server.services;
  const upload = join(config.DATA_DIR, `up-${crypto.randomUUID()}`);
  copyFileSync(path, upload);
  const { size } = statSync(path);
  const made = await assets.create({
    ownerId: ana.userId,
    projectId,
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
  await until(async () => !existsSync(upload));
  const asset = await until(async () => {
    const now = await assets.get(made.id, ana.userId);
    return ["ready", "failed"].includes(now.status) && now;
  });
  const stored = (name: keyof typeof asset.files) =>
    join(config.DATA_DIR, "files", asset.files[name]!);
  return { ...asset, stored };
}

const near = (value: number | null, wanted: number, slack: number) =>
  expect(Math.abs((value ?? Number.NaN) - wanted), `${value} vs ${wanted}`).toBeLessThanOrEqual(
    slack,
  );

/** The Multi-Picture Format: a list of pictures in the first one, then the others. */
function twoPictures(jpeg: Buffer) {
  const first = jpeg.length + 90;
  const list = Buffer.from(
    [
      "ffe200584d504600 4d4d002a00000008 0003",
      "b0000007 00000004 30313030 b0010004 00000001 00000002 b0020007 00000020 00000032 00000000",
      "00030000 00000000 00000000 00000000 00000000 00000000 00000000 00000000",
    ]
      .join("")
      .replaceAll(" ", ""),
    "hex",
  );
  list.writeUInt32BE(first, 62);
  list.writeUInt32BE(jpeg.length, 78);
  list.writeUInt32BE(first - 10, 82);
  return Buffer.concat([jpeg.subarray(0, 2), list, jpeg.subarray(2), jpeg]);
}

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

test("the parts of a copy can be read while it is made, and hold the same pictures", async () => {
  const { assets, config, ffmpeg } = server.services;
  const { body: project } = await ana("POST", "/api/projects", { name: "Parts" });
  const film = await make(
    "film.mp4",
    ...["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=40", "-f", "lavfi", "-i", "sine=d=40"],
    ...["-pix_fmt", "yuv420p", "-preset", "ultrafast", "-g", "300"],
  );
  const whole = ingest(film, "video/mp4", "video", project.id);
  const early = await until(async () => {
    const [asset] = await assets.list(ana.userId, { projectId: project.id });
    return asset?.files.parts ? asset : null;
  }, 40_000);
  expect(early).toMatchObject({ status: "ready", files: { original: expect.any(String) } });
  expect(early.files.proxy).toBeUndefined();
  expect((await ana("GET", `/api/assets/${early.id}/parts/parts.m3u8`)).status).toBe(200);

  const { id, stored, files } = await whole;
  // The copy takes their place, but someone may still be playing them.
  expect(files).toMatchObject({ proxy: expect.any(String) });
  expect(files.parts).toBeUndefined();
  const url = `/api/assets/${id}/parts`;
  const names = ["init.mp4", ...Array.from({ length: 40 }, (_, i) => `parts${i}.m4s`)];
  const pieces = names.map((name) => readFileSync(join(assets.partsPath(id), name)));
  const joined = join(config.DATA_DIR, "joined.mp4");
  writeFileSync(joined, Buffer.concat(pieces));
  const pictures = async (path: string) => {
    const { stdout } = await ffmpeg.run(["-i", path, "-map", "0:v", "-f", "md5", "pipe:1"]);
    return stdout.toString();
  };
  expect(await pictures(joined)).toBe(await pictures(stored("proxy")));

  const some = await server.app.request(`${url}/parts1.m4s`, {
    headers: { cookie: ana.cookie, range: "bytes=4-7" },
  });
  expect(some.status).toBe(206);
  expect(Buffer.from(await some.arrayBuffer())).toEqual(pieces[2]!.subarray(4, 8));
  const bob = await server.signUp("bob-parts");
  expect((await bob("GET", `${url}/parts.m3u8`)).status).toBe(404);
  expect((await ana("GET", `${url}/..%2f..%2fuploads`)).status).toBe(404);
}, 90_000);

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
  expect(proxy.video).toMatchObject({ codec: "h264", width: 720, height: 1280, hdr: null });
  expect(proxy.video!.fps).toBe(asset.fps);
  near(proxy.durationMs, 3000, 70);
}, 60_000);

test("HDR with only its brightness curve labelled, and pictures far apart", async () => {
  const pq = await make(
    "pq.mkv",
    ...["V", "-vf", "setparams=color_trc=smpte2084:colorspace=unknown:color_primaries=unknown"],
    ...["-pix_fmt", "yuv420p10le", "-c:v", "libx265", "-preset", "ultrafast"],
    ...["-x265-params", "log-level=error:transfer=smpte2084"],
  );
  const { video } = await server.services.ffmpeg.probe(pq);
  expect(video!.hdr).toMatchObject({ transfer: "smpte2084", matrix: "bt2020nc" });
  const asset = await ingest(pq, "video/x-matroska");
  expect(Object.keys(asset.files)).toContain("strip");

  const slow = await make("slow.mkv", "V", "-vf", "scale=64:36,setpts=N*200/TB", "-frames:v", "3");
  const started = Date.now();
  const ready = until(async () => {
    const [newest] = await server.services.assets.list(ana.userId, {});
    return newest!.mime === "video/x-matroska" && newest!.status === "ready" && newest;
  });
  const whole = ingest(slow, "video/x-matroska");
  await ready;
  expect(Date.now() - started).toBeLessThan(15_000);
  near((await whole).durationMs, 600_000, 201_000);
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

  const two = await make(
    "two.mp3",
    ...["-i", cover, "-i", cover, "A", "-map", "2:a", "-map", "0:v", "-map", "1:v"],
    ...["-c:v", "mjpeg", "-disposition:v", "attached_pic"],
  );
  expect(await ingest(two, "audio/mpeg", "audio")).toMatchObject({
    status: "ready",
    kind: "audio",
  });

  // The two sides cancel each other out when they are added up.
  const wide = await make("wide.wav", "A", "-af", "pan=stereo|c0=c0|c1=-1*c0");
  near(readFileSync((await ingest(wide, "audio/wav", "audio")).stored("peaks"))[50]!, 128, 6);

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

  // Two pictures in one file, as many phones write.
  const jpeg = readFileSync(await make("a.jpg", "V", "-frames:v", "1"));
  const pair = join(dir, "pair.jpg");
  writeFileSync(pair, twoPictures(jpeg));
  expect((await server.services.ffmpeg.probe(pair)).format).toBe("jpeg_mpf");
  expect(await ingest(pair, "image/jpeg", "image")).toMatchObject({
    ...{ status: "ready", kind: "image", mime: "image/jpeg", width: 640 },
  });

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

  // A piece cut from the middle of a recording keeps its old times.
  const piece = await make("piece.mkv", "V", "-output_ts_offset", "20", "-pix_fmt", "yuv420p");
  near((await ingest(piece, "video/x-matroska")).durationMs, 3000, 60);
  // Some programs state the length without the time before the first picture.
  for (const late of ["20", "2"]) {
    const args = ["V", "-output_ts_offset", late, "-pix_fmt", "yuv420p"];
    const other = await make(`other${late}.mkv`, ...args);
    const bytes = readFileSync(other);
    bytes.writeDoubleBE(3000, bytes.indexOf(Buffer.from("448988", "hex")) + 3);
    writeFileSync(other, bytes);
    near((await ingest(other, "video/x-matroska")).durationMs, 3000, 70);
  }

  // Colours stored in a way that FFmpeg cannot convert.
  const rare = await make(
    "rare.mp4",
    ...["V", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-bsf:v"],
    "h264_metadata=matrix_coefficients=8",
  );
  expect((await server.services.ffmpeg.probe(rare)).video!.assumeMatrix).toBe("smpte170m");
  expect(Object.keys((await ingest(rare, "video/mp4")).files)).toContain("strip");

  const thin = await make("thin.png", "V", "-vf", "scale=3000:2", "-frames:v", "1");
  expect(await ingest(thin, "image/png", "image")).toMatchObject({ status: "ready", height: 2 });

  // Sound that starts late stays late.
  const late = await make("late.mp4", "V", "-itsoffset", "1", "A", "-pix_fmt", "yuv420p");
  const shifted = await ingest(late, "video/mp4");
  const peaks = readFileSync(shifted.stored("peaks"));
  expect(Math.max(...peaks.subarray(0, 95))).toBeLessThan(3);
  expect(peaks[110]).toBeGreaterThan(100);
}, 60_000);

test("the price of a transcript is for the sound, which can end before the picture", async () => {
  const { config, speech } = server.services;
  config.ELEVENLABS_API_KEY = "test";
  const video = await make(
    "short-sound.mp4",
    "V",
    "A",
    "-af",
    "atrim=end=1",
    "-pix_fmt",
    "yuv420p",
  );
  const mixed = await ingest(video, "video/mp4");
  near(mixed.durationMs, 3000, 100);
  await until(async () => (await server.services.assets.get(mixed.id, ana.userId)).files.peaks);
  const { provider, usd } = await speech.estimate(mixed.id, ana.userId);
  expect(provider).toBe("elevenlabs");
  // 20 cents an hour, for one second.
  near(usd, 0.2 / 3600, 0.02 / 3600);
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

  // This kind of file still plays up to where it was cut.
  const half = await make("half.mkv", "V", "-pix_fmt", "yuv420p", "-g", "15");
  truncateSync(half, statSync(half).size >> 1);
  const partly = await ingest(half, "video/x-matroska");
  expect(partly.status).toBe("ready");
  expect(partly.error).toMatch(/ends early. Only the first 0:0[12] could be read/);
  expect(partly.durationMs).toBeLessThan(2500);

  // One picture an hour would become millions of frames.
  const sparse = await make("sparse.mkv", "V", "-vf", "setpts=N*3600/TB", "-frames:v", "20");
  expect((await ingest(sparse, "video/x-matroska")).error).toMatch(/longer than 6 hours/);

  expect((await ingest(cut, "video/mp4")).error).toMatch(/damaged or incomplete/);
  expect((await ingest(bomb, "image/png", "image")).error).toMatch(/over 120 megapixels/);
  for (const path of [text, playlist, hls, svg, empty]) {
    const asset = await ingest(path, "video/mp4");
    expect([asset.status, asset.files]).toEqual(["failed", {}]);
    expect(asset.error).toMatch(/not a video, picture, or sound file/);
  }
  expect(readdirSync(join(server.services.config.DATA_DIR, "work"))).toEqual([]);
}, 60_000);

test("measures loudness", async () => {
  const { ffmpeg } = server.services;
  const tone = await make("tone.wav", "-f", "lavfi", "-i", "sine=1000:d=4");
  const { lufs, truePeakDb } = await ffmpeg.loudness(tone);
  near(lufs, -21, 1);
  near(truePeakDb, -18, 1);
  const hush = await make("hush.wav", "-f", "lavfi", "-i", "anullsrc=d=2");
  expect((await ffmpeg.loudness(hush)).lufs).toBe(Number.NEGATIVE_INFINITY);
}, 60_000);

test("cancelled, deleted, or crashed before it starts: nothing is left waiting", async () => {
  // Nothing runs jobs on this server until the end. In a shared database the first server would.
  const quiet = await testServer({}, { database: await openDatabase({}) });
  registerMediaJobs(quiet.services);
  const { assets, jobs, config, database } = quiet.services;
  const { userId } = await quiet.signUp("bo");
  const picture = await make("later.png", "V", "-frames:v", "1");
  const queued = async () => {
    const upload = join(config.DATA_DIR, crypto.randomUUID());
    copyFileSync(picture, upload);
    const shared = { ownerId: userId, status: "uploading", source: "upload" } as const;
    const made = await assets.create({ ...shared, kind: "image", name: "a", mime: "image/png" });
    await assets.ingest(made, upload);
    const [job] = await database.db
      .select()
      .from(jobTable)
      .where(sql`${jobTable.payload}->>'assetId' = ${made.id}`);
    return { id: made.id, upload, job: job! };
  };
  const [cancelled, deleted, crashed, working] = await Promise.all([1, 2, 3, 4].map(queued));

  await jobs.cancel(cancelled!.job.id, userId);
  expect(await assets.get(cancelled!.id, userId)).toMatchObject({ status: "failed" });
  expect(existsSync(cancelled!.upload)).toBe(false);

  await assets.remove(deleted!.id, userId);
  await database.db.update(jobTable).set({ attempts: 3 }).where(eq(jobTable.id, crashed!.job.id));
  // Previews that cannot be made do not take away a file that works.
  await assets.update(working!.id, { status: "ready" });
  await jobs.cancel(working!.job.id, userId);
  expect(await assets.get(working!.id, userId)).toMatchObject({ status: "ready", error: null });

  await jobs.start(2);
  await until(async () => !existsSync(deleted!.upload));
  const failed = await until(async () => {
    const now = await assets.get(crashed!.id, userId);
    return now.status === "failed" && now;
  });
  expect(failed.error).toMatch(/stopped too many times/);
  // The job ends a moment after its file does.
  await until(async () => (await jobs.get(crashed!.job.id, userId)).status === "failed");
  // The file was not at fault, so it is still there for another try.
  await jobs.retry(crashed!.job.id, userId);
  await until(async () => (await assets.get(crashed!.id, userId)).status === "ready");
  await quiet.close();
}, 60_000);

/** Hands over a file as the end of an upload does, and says how its asset and its job are. */
async function add(path: string, ownerId: string) {
  const { assets, config, database, jobs } = server.services;
  const upload = join(config.DATA_DIR, `up-${crypto.randomUUID()}`);
  copyFileSync(path, upload);
  const file = { name: "file", mime: "video/mp4", sizeBytes: statSync(path).size };
  const about = { kind: "video", status: "uploading", source: "upload" } as const;
  const made = await assets.create({ ownerId, projectId: null, ...about, ...file });
  await assets.ingest(made, upload);
  const ofAsset = sql`${jobTable.payload}->>'assetId' = ${made.id}`;
  const [row] = await database.db.select({ id: jobTable.id }).from(jobTable).where(ofAsset);
  return {
    upload,
    asset: () => assets.get(made.id, ownerId),
    job: () => jobs.get(row!.id, ownerId),
  };
}

test("a file can be used while the previews of others hold up its own", async () => {
  const bob = await server.signUp("bob");
  const path = await make("turns.mp4", "V");
  // Two are at work somewhere, which is all that one person gets at a time.
  const previews = "asset.ingest.previews";
  const free = await fillPlaces(server, ana.userId, previews, previews);
  const third = await add(path, ana.userId);
  const other = await add(path, bob.userId);
  await until(async () => (await other.job()).status === "succeeded", 40_000);
  expect(await third.asset()).toMatchObject({ status: "ready", error: null });
  expect((await third.asset()).files).toMatchObject({ original: expect.any(String) });
  expect(await third.job()).toMatchObject({ status: "queued", type: previews, attempts: 0 });
  await free();
  await until(async () => (await third.job()).status === "succeeded", 40_000);
  expect((await third.asset()).files).toMatchObject({ proxy: expect.any(String) });
}, 90_000);

test("a failed file that is tried again has not failed while it waits for its turn", async () => {
  const { db } = server.services.database;
  const { assets, jobs } = server.services;
  const cat = await server.signUp("cat");
  const free = await fillPlaces(server, cat.userId, "asset.ingest", "asset.ingest");
  const { job, asset } = await add(await make("waits.mp4", "V"), cat.userId);
  const { id } = await job();
  await assets.update((await asset()).id, { status: "failed", error: "Please try again." });
  await db.update(jobTable).set({ status: "failed", attempts: 3 }).where(eq(jobTable.id, id));
  await jobs.retry(id, cat.userId);
  expect(await job()).toMatchObject({ status: "queued" });
  expect(await asset()).toMatchObject({ status: "processing", error: null });
  await free();
  await until(async () => (await job()).status === "succeeded", 40_000);
  expect(await asset()).toMatchObject({ status: "ready", error: null });
}, 60_000);

test("a preview that is made again says no old error while it waits for its turn", async () => {
  const { db } = server.services.database;
  const { assets, jobs } = server.services;
  const { userId } = await server.signUp("dee");
  const previews = "asset.ingest.previews";
  const free = await fillPlaces(server, userId, previews, previews);
  const { job, asset } = await add(await make("copy.mp4", "V"), userId);
  const { id } = await until(async () => {
    const now = await job();
    return now.type === previews && now;
  }, 20_000);
  await assets.update((await asset()).id, { error: "Please try again." });
  await db.update(jobTable).set({ status: "failed", attempts: 3 }).where(eq(jobTable.id, id));
  await jobs.retry(id, userId);
  expect(await job()).toMatchObject({ status: "queued" });
  expect(await asset()).toMatchObject({ status: "ready", error: null });
  await free();
  await until(async () => (await job()).status === "succeeded", 40_000);
}, 60_000);

/** Keeps the preview copies that `which` picks from getting made, until the test is done with them. */
function holdCopies(which: (options: { timeoutMs?: number }) => boolean = () => true) {
  const { ffmpeg } = server.services;
  const run = ffmpeg.run.bind(ffmpeg);
  const held = new AbortController();
  const spy = vi.spyOn(ffmpeg, "run").mockImplementation(async (args, options = {}) => {
    if (args.includes("libx264") && which(options)) {
      const over = AbortSignal.any([held.signal, ...(options.signal ? [options.signal] : [])]);
      if (!over.aborted) await new Promise((resolve) => over.addEventListener("abort", resolve));
    }
    return run(args, options);
  });
  return () => {
    held.abort();
    spy.mockRestore();
  };
}

test.each([
  ["the same person", ["fay", "fay"]],
  ["two other people", ["gil", "hal"]],
])(
  "four short files do not wait for two films of %s",
  async (_, names) => {
    const [short, film] = await Promise.all([
      make("short.mp4", "V"),
      make("film.mp4", ..."-f lavfi -i testsrc2=s=64x36:r=5:d=200".split(" ")),
    ]);
    const people = new Map<string, string>();
    for (const name of new Set(names)) people.set(name, (await server.signUp(name)).userId);
    const owners = names.map((name) => people.get(name)!);
    const goOn = holdCopies(({ timeoutMs = 0 }) => timeoutMs > 60 * 60_000);
    try {
      const films = await Promise.all(owners.map((owner) => add(film, owner)));
      for (const { job } of films)
        await until(async () => {
          const { type, status } = await job();
          return type === "asset.ingest.film" && status === "running";
        }, 20_000);
      const me = names[0] === names[1] ? owners[0]! : ana.userId;
      const clips = await Promise.all([1, 2, 3, 4].map(() => add(short, me)));
      for (const { job } of clips)
        await until(async () => (await job()).status === "succeeded", 40_000);
      for (const { job } of films) expect((await job()).status).toBe("running");
      goOn();
      for (const { job } of films)
        await until(async () => (await job()).status === "succeeded", 40_000);
    } finally {
      goOn();
    }
  },
  120_000,
);

test("stopped or deleted while its previews are made: the place is free, and a file stays", async () => {
  const { assets, jobs } = server.services;
  const { userId } = await server.signUp("ivy");
  const path = await make("stopped.mp4", "V");
  const goOn = holdCopies();
  try {
    const [stopped, deleted] = [await add(path, userId), await add(path, userId)];
    for (const { job } of [stopped, deleted])
      await until(async () => {
        const { type, status } = await job();
        return type === "asset.ingest.previews" && status === "running";
      }, 20_000);
    await jobs.cancel((await stopped.job()).id, userId);
    await assets.remove((await deleted.asset()).id, userId);
    for (const { job } of [stopped, deleted])
      await until(async () => (await job()).status === "cancelled");
    const error = "Making it was cancelled.";
    expect(await stopped.asset()).toMatchObject({ status: "ready", error });
    await until(async () => !existsSync(stopped.upload) && !existsSync(deleted.upload));
    goOn();
    // Both places of this person were taken.
    const next = await add(path, userId);
    await until(async () => (await next.job()).status === "succeeded", 40_000);
    await jobs.retry((await stopped.job()).id, userId);
    await until(async () => (await stopped.job()).status === "succeeded", 40_000);
    expect(await stopped.asset()).toMatchObject({ status: "ready", error: null });
  } finally {
    goOn();
  }
}, 90_000);

test("a worker that dies before or during the previews: another one makes them", async () => {
  const { db } = server.services.database;
  const { userId } = await server.signUp("joe");
  const previews = "asset.ingest.previews";
  const free = await fillPlaces(server, userId, previews, previews);
  const file = await add(await make("dies.mp4", "V"), userId);
  const waits = () => until(async () => (await file.job()).type === previews, 20_000);
  await waits();
  const { id } = await file.job();
  const died = { status: "running", attempts: 1, leaseUntil: new Date(0) } as const;
  // The file was made usable, and the worker died before it could say so.
  await db
    .update(jobTable)
    .set({ ...died, type: "asset.ingest" })
    .where(eq(jobTable.id, id));
  await waits();
  expect(await file.asset()).toMatchObject({ status: "ready", error: null });
  await db.update(jobTable).set(died).where(eq(jobTable.id, id));
  await free();
  await until(async () => (await file.job()).status === "succeeded", 40_000);
  expect(await file.asset()).toMatchObject({ status: "ready", error: null });
  expect((await file.asset()).files).toMatchObject({ proxy: expect.any(String) });
}, 90_000);

test("parts that are deleted are not listed any more: made again, or stopped", async () => {
  const { assets, jobs } = server.services;
  const { userId } = await server.signUp("kay");
  const previews = "asset.ingest.previews";
  const path = await make("parts.mp4", "V");
  const free = await fillPlaces(server, userId, previews, previews);
  // As a worker leaves it that dies once the first parts can be played.
  const withParts = async () => {
    const file = await add(path, userId);
    await until(async () => (await file.job()).type === previews, 20_000);
    const { id, files } = await file.asset();
    const part = join(assets.partsPath(id), "old.m4s");
    mkdirSync(assets.partsPath(id), { recursive: true });
    writeFileSync(part, "");
    await assets.update(id, { files: { ...files, parts: `assets/${id}/parts` } });
    return { ...file, part };
  };
  const [again, stopped] = [await withParts(), await withParts()];
  const listed: boolean[] = [];
  const update = assets.update.bind(assets);
  const spy = vi.spyOn(assets, "update").mockImplementation(async (id, change) => {
    if (id === (await stopped.asset()).id) listed.push(existsSync(stopped.part));
    return update(id, change);
  });
  const goOn = holdCopies();
  try {
    await jobs.cancel((await stopped.job()).id, userId);
    // The first word about it came while the parts were still there.
    expect(listed[0]).toBe(true);
    expect((await stopped.asset()).files).not.toHaveProperty("parts");
    await free();
    await until(async () => !existsSync(again.part), 20_000);
    expect((await again.asset()).files).not.toHaveProperty("parts");
    goOn();
    await until(async () => (await again.job()).status === "succeeded", 40_000);
  } finally {
    goOn();
    spy.mockRestore();
  }
}, 90_000);

test("previews that take too long are not tried again, and the file still works", async () => {
  const { ffmpeg, database } = server.services;
  const run = ffmpeg.run.bind(ffmpeg);
  const spy = vi
    .spyOn(ffmpeg, "run")
    .mockImplementation(async (args, options) =>
      args.includes("libx264")
        ? new Promise((_, fail) =>
            setTimeout(() => fail(new FfmpegError("too slow", "timed-out")), 1500),
          )
        : run(args, options),
    );
  const asset = await ingest(await make("hard.mp4", "V", "-pix_fmt", "yuv420p"), "video/mp4");
  spy.mockRestore();
  const error = expect.stringMatching(/took too long/);
  expect(asset).toMatchObject({ status: "ready", error });
  const [job] = await database.db
    .select()
    .from(jobTable)
    .where(sql`${jobTable.payload}->>'assetId' = ${asset.id}`);
  expect(job).toMatchObject({ status: "failed", attempts: 1, error });
}, 60_000);

test("a file that works says why it has no preview, in every project that uses it", async () => {
  const { ffmpeg, events, projects, jobs, database } = server.services;
  const { id: projectId } = await projects.create(ana.userId, "First");
  const { id: elsewhere } = await projects.create(ana.userId, "Second");
  const run = ffmpeg.run.bind(ffmpeg);
  const spy = vi
    .spyOn(ffmpeg, "run")
    .mockImplementation(async (args, options) =>
      args.includes("libx264")
        ? Promise.reject(new FfmpegError("Conversion failed!"))
        : run(args, options),
    );
  const heard: unknown[] = [];
  const work: unknown[] = [];
  const stop = events.subscribe((event) => {
    if (event.projectId === projectId && event.type === "asset") heard.push(event.data);
    if (event.projectId === projectId && event.type === "job") work.push(event.data);
  });
  const clip = await make("no-copy.mp4", "V", "-pix_fmt", "yuv420p");
  const asset = await ingest(clip, "video/mp4", "video", projectId);
  spy.mockRestore();
  const why = { status: "ready", error: expect.stringMatching(/could not make a copy/) };
  expect(asset).toMatchObject({ ...why, files: { original: expect.any(String) } });
  expect(asset.files.proxy).toBeUndefined();
  await until(async () => heard.some((data) => (data as { error: string | null }).error));
  expect(heard.at(-1)).toMatchObject({ ...why, id: asset.id });
  await until(async () => work.some((data) => (data as { status: string }).status === "failed"));
  expect(work.at(-1)).toMatchObject({ status: "failed", assetId: asset.id });
  stop();

  const { id, kind, name, durationMs, width, height, hasAudio } = asset;
  const ref = { id, kind, name, durationMs, width, height, hasAudio };
  await ana("POST", `/api/projects/${elsewhere}/commits`, {
    ops: [{ type: "asset.add", asset: ref }],
    label: "Use it",
  });
  const { body } = await ana("GET", `/api/assets?projectId=${elsewhere}`);
  expect(body).toMatchObject([{ ...why, id }]);

  // Another try that works takes the reason away.
  const [job] = await database.db
    .select()
    .from(jobTable)
    .where(sql`${jobTable.payload}->>'assetId' = ${id}`);
  await jobs.retry(job!.id, ana.userId);
  const again = await until(async () => {
    const now = await server.services.assets.get(id, ana.userId);
    return now.files.proxy && now;
  });
  expect(again).toMatchObject({ status: "ready", error: null });
}, 60_000);

test("sound with a hole of hours is left out of a video, and refused by itself", async () => {
  // Sound that stops for five hours, and sound that begins after five hours.
  const pause = ["-f", "lavfi", "-i", "sine=d=2:r=48000,asetpts='PTS+gte(T,1)*18000/TB'"];
  const videos = [
    await make("pause.mkv", "V", ...pause),
    await make("begin.mkv", "V", "-itsoffset", "18000", "A"),
  ];
  for (const path of videos) {
    const asset = await ingest(path, "video/x-matroska");
    expect(asset).toMatchObject({ status: "ready", hasAudio: false });
    expect(asset.error).toMatch(/sound was left out/);
    expect(asset.files.strip).toBeDefined();
    near(asset.durationMs, 3000, 70);
  }
  const alone = await ingest(await make("pause.mka", ...pause), "audio/x-matroska", "audio");
  expect(alone.status).toBe("failed");
  expect(alone.error).toMatch(/stops for more than 20 minutes/);
}, 60_000);

test("sound that stops for half an hour stays, with its waveform", async () => {
  const pause = ["-f", "lavfi", "-i", "sine=d=2:r=48000,asetpts='PTS+gte(T,1)*1800/TB'"];
  const asset = await ingest(await make("half.mkv", "V", ...pause), "video/x-matroska");
  expect(asset).toMatchObject({ status: "ready", hasAudio: true, error: null });
  expect(asset.files.peaks).toBeDefined();
}, 60_000);

test("a full disk does not blame the file", async () => {
  const picture = ["-f", "lavfi", "-i", "testsrc2=d=1", "-f", "mjpeg", "/dev/full"];
  const full = server.services.ffmpeg.run(picture);
  await expect(full).rejects.toMatchObject({ reason: "disk-full" });
}, 60_000);

test("a machine without FFmpeg does not blame the file", async () => {
  const broken = new Ffmpeg({ FFMPEG_PATH: "/nowhere/ffmpeg", FFPROBE_PATH: "/nowhere/ffprobe" });
  // The first server has FFmpeg, and would do the job if they shared a database.
  const other = await testServer({}, { database: await openDatabase({}) });
  registerMediaJobs({ ...other.services, ffmpeg: broken });
  const { assets, jobs, config } = other.services;
  const { userId } = await other.signUp("cy");
  const upload = join(config.DATA_DIR, "up");
  copyFileSync(await make("fine.png", "V", "-frames:v", "1"), upload);
  const shared = { ownerId: userId, status: "uploading", source: "upload" } as const;
  const made = await assets.create({ ...shared, kind: "image", name: "a", mime: "image/png" });
  await assets.ingest(made, upload);
  await jobs.start(1);
  const [job] = await until(async () => {
    const rows = await other.services.database.db.select().from(jobTable);
    return rows[0]?.error && rows;
  });
  expect(job).toMatchObject({ status: "queued", attempts: 1 });
  expect((await assets.get(made.id, userId)).status).toBe("processing");
  expect(existsSync(upload)).toBe(true);
  await other.close();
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

test("FFmpeg that ended just before it was stopped leaves nobody waiting for its output", async () => {
  const controller = new AbortController();
  const lines = ["-f", "lavfi", "-i", "color=s=16x16:d=1", "-f", "framecrc", "pipe:1"];
  const run = server.services.ffmpeg.run(lines, {
    signal: controller.signal,
    read: async (stdout) => {
      // Long over, and nobody has read what it wrote.
      await sleep(1000);
      controller.abort("cancelled");
      for await (const _ of createInterface({ input: stdout }));
    },
  });
  await expect(run).rejects.toBe("cancelled");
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
