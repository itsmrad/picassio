import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Clip, type ClipInput, newId, type Op, type ProjectDoc, Track } from "@picassio/core";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { PER_MINUTE } from "../src/access/limits.ts";
import { forgetSnapshots, runExport } from "../src/media/export.ts";
import { ExportSettings, expectedBytes, planExport } from "../src/media/export-settings.ts";
import { FfmpegError } from "../src/media/ffmpeg.ts";
import { type Chip, findChip, isWorthChip } from "../src/media/hardware.ts";
import { registerMediaJobs, sweep } from "../src/media/index.ts";
import { FrameRenderer } from "../src/media/pictures.ts";
import {
  mostThreads,
  renderParts,
  renderThreads,
  threadsWhenFree,
} from "../src/media/render-pool.ts";
import { fillPlaces, testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let dir: string;
/** 40 s at 30 fps. Every frame carries its number as black and white bars; a beep marks each second. */
let film: string;
let song: string;

const BITS = 12;
const BARS = [
  "geq=lum='if(mod(floor(N/pow(2,X)),2),235,16)':cb=128:cr=128",
  "scale=480:270:flags=neighbor,setsar=1",
].join(",");
const numbered = (fps: string, seconds: number) => [
  ...["-f", "lavfi", "-i", `nullsrc=s=${BITS}x2:r=${fps}:d=${seconds},format=yuv420p,${BARS}`],
  ...[
    "-f",
    "lavfi",
    "-i",
    `aevalsrc='0.5*sin(2*PI*1000*t)*lt(mod(t,1),0.02)':s=48000:d=${seconds}`,
  ],
  ...["-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-c:a", "aac"],
];

beforeAll(async () => {
  // A fast machine makes more exports in a minute here than a person may.
  PER_MINUTE.export = 1000;
  server = await testServer();
  ana = await server.signUp("ana");
  dir = mkdtempSync(join(server.services.config.DATA_DIR, "made-"));
  registerMediaJobs(server.services);
  await server.services.jobs.start(3);
  [film, song] = await Promise.all([
    importFile("film.mp4", "video/mp4", numbered("30", 40)),
    importFile("song.wav", "audio/wav", ["-f", "lavfi", "-i", "sine=300:d=40:r=48000"]),
  ]);
}, 60_000);
afterAll(() => server.close());

async function importFile(name: string, mime: string, args: string[]): Promise<string> {
  const { assets, ffmpeg } = server.services;
  const path = join(dir, name);
  await ffmpeg.run([...args, path]);
  const kind = mime.split("/")[0] as "video" | "audio" | "image";
  const shared = { ownerId: ana.userId, status: "uploading", source: "upload" } as const;
  const { id } = await assets.create({ ...shared, kind, name, mime });
  await assets.ingest(await assets.get(id, ana.userId), path);
  await until(async () => (await assets.get(id, ana.userId)).status === "ready", 30_000);
  return id;
}

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;
type NewTrack = { role: string; kind?: string; muted?: boolean; clips: WithoutId<ClipInput>[] };

async function project(tracks: NewTrack[], canvas = {}) {
  const { id } = (await ana("POST", "/api/projects", { name: "Trip", canvas })).body;
  const { assets, projects } = server.services;
  const doc: ProjectDoc = structuredClone((await projects.get(id, ana.userId)).doc);
  for (const asset of await assets.list(ana.userId, {})) {
    const { width, height, kind, name, durationMs, hasAudio } = asset;
    doc.assets[asset.id] = { id: asset.id, width, height, kind, name, durationMs, hasAudio };
  }
  doc.tracks = tracks.map(({ clips, ...track }) =>
    Track.parse({
      ...{ id: newId("trk"), name: track.role, kind: "visual", ...track },
      clips: clips.map((c) => Clip.parse({ id: newId("clip"), ...c })),
    }),
  );
  await commit(id, [{ type: "doc.restore", doc }]);
  return id as string;
}

const commit = async (id: string, ops: Op[]) =>
  expect((await ana("POST", `/api/projects/${id}/commits`, { ops, label: "Edit" })).status).toBe(
    200,
  );

async function exported(projectId: string, settings: Record<string, unknown>) {
  const asked = await ana("POST", `/api/projects/${projectId}/exports`, settings);
  expect(asked.status, JSON.stringify(asked.body)).toBe(201);
  const job = await until(async () => {
    const now = (await ana("GET", `/api/jobs/${asked.body.id}`)).body;
    return now.finishedAt && now;
  }, 60_000);
  expect(job.status, job.error).toBe("succeeded");
  const asset = await server.services.assets.get(job.result.assetId, ana.userId);
  const path = join(server.services.config.DATA_DIR, "files", asset.files.original!);
  return { jobId: job.id, asset, path, info: await server.services.ffmpeg.probe(path) };
}

/** Reads the number on every frame. */
async function frameNumbers(path: string): Promise<number[]> {
  const { stdout } = await server.services.ffmpeg.run([
    ...["-i", path, "-vf", `scale=${BITS}:1:flags=area,format=gray`, "-fps_mode", "passthrough"],
    ...["-f", "rawvideo", "pipe:1"],
  ]);
  return Array.from({ length: stdout.length / BITS }, (_, frame) => {
    const bars = stdout.subarray(frame * BITS, (frame + 1) * BITS);
    return bars.reduce((sum, value, bit) => sum + (value > 128 ? 2 ** bit : 0), 0);
  });
}

/**
 * How many milliseconds each beep is off. `wanted` holds the middle of each. Every other place has
 * to be quiet, except around a cut, where a changed speed can let a little of the next sound in.
 */
async function beepsOff(path: string, wanted: number[]): Promise<number[]> {
  const { stdout } = await server.services.ffmpeg.run([
    ...["-i", path, "-map", "0:a", "-af", "aresample=async=1:first_pts=0"],
    ...["-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"],
  ]);
  const power = new Float32Array(stdout.length / 4).map((_, i) => stdout.readFloatLE(i * 4) ** 2);
  const off = wanted.map((ms) => {
    const start = Math.max(0, (ms - 60) * 48);
    const near = power.slice(start, (ms + 60) * 48);
    const total = near.reduce((sum, p) => sum + p, 0);
    expect(total, `beep at ${ms} ms`).toBeGreaterThan(50);
    return (start + near.reduce((sum, p, i) => sum + p * i, 0) / total) / 48 - ms;
  });
  for (const ms of [...wanted, 1967, 5000, 7000, 9000]) {
    power.fill(0, Math.max(0, (ms - 60) * 48), (ms + 60) * 48);
  }
  expect(power.reduce((loudest, p) => Math.max(loudest, p), 0)).toBeLessThan(0.01);
  return off;
}

const count = (from: number, length: number, step = 1) =>
  Array.from({ length }, (_, i) => from + Math.floor(i * step));

const inSync = (off: number[], slack: number) =>
  expect(Math.max(...off.map(Math.abs)), off.map((ms) => ms.toFixed(1)).join(" ")).toBeLessThan(
    slack,
  );

const cuts = (asset: string): NewTrack => ({
  role: "main",
  clips: [
    { type: "video", assetId: asset, startMs: 0, durationMs: 1967, inMs: 0 },
    // Starts between two whole milliseconds, 59 frames in, at source frame 310.
    { type: "video", assetId: asset, startMs: 1967, durationMs: 3033, inMs: 10_333 },
    { type: "video", assetId: asset, startMs: 5000, durationMs: 2000, inMs: 20_000, speed: 2 },
    { type: "video", assetId: asset, startMs: 7000, durationMs: 2000, inMs: 5500, speed: 0.5 },
    // Runs in smaller steps than the parts an export is rendered in.
    { type: "video", assetId: asset, startMs: 9000, durationMs: 3000, inMs: 30_000 },
  ],
});
const cutFrames = [
  ...count(0, 59),
  ...count(310, 91),
  ...count(600, 60, 2),
  ...count(165, 60, 0.5),
  ...count(900, 90),
];
/** The middle of each beep. They last 20 ms in the film. */
const cutBeeps = [
  ...[10, 1010],
  ...[1967 + 677, 1967 + 1677, 1967 + 2677],
  ...[5005, 5505, 6005, 6505],
  8020,
  ...[9010, 10_010, 11_010],
];

test("every cut lands on its frame, and sound stays with the picture", async () => {
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const { info, asset, path } = await exported(id, { format: "mp4" });
  expect(info.video).toMatchObject({ codec: "h264", width: 480, height: 270, rate: "30/1" });
  expect(info.audio).toMatchObject({ codec: "aac", channels: 2, sampleRate: 48_000 });
  expect(Math.abs(info.durationMs - 12_000)).toBeLessThan(25);
  expect(asset).toMatchObject({ name: "Trip.mp4", source: "export", status: "ready" });
  expect(await frameNumbers(path)).toEqual(cutFrames);
  inSync(await beepsOff(path, cutBeeps), 10);
}, 60_000);

test("two buffers take turns, and a frame stays whole while the next is read", async () => {
  const { assets, config, ffmpeg, projects } = server.services;
  const clip = { type: "video", assetId: film, startMs: 0, durationMs: 2000 } as const;
  const id = await project([{ role: "main", clips: [clip] }]);
  const { doc } = await projects.get(id, ana.userId);
  const { original } = (await assets.get(film, ana.userId)).files;
  const path = join(config.DATA_DIR, "files", original!);
  const files = { [film]: { path, info: await ffmpeg.probe(path) } };
  const size = { width: 480, height: 270 };
  const { signal } = new AbortController();
  const renderer = new FrameRenderer({ ffmpeg, doc, files, size, fps: 30, signal });
  const numberOn = (frame: Buffer) =>
    count(0, BITS).reduce((sum, bit) => {
      const [x, y] = [(bit + 0.5) * (size.width / BITS), size.height / 2];
      return sum + (frame[(y * size.width + x) * 4]! > 128 ? 2 ** bit : 0);
    }, 0);
  const frames: Buffer[] = [];
  const numbers: number[][] = [];
  for (const i of count(0, 30)) {
    frames.push(await renderer.render((i * 1000) / 30));
    numbers.push(frames.slice(-2).map(numberOn));
  }
  await renderer.close();
  expect(numbers).toEqual([[0], ...count(1, 29).map((n) => [n - 1, n])]);
  expect(new Set(frames.map((frame) => frame.buffer)).size).toBe(2);
});

test("drawn frames are the same frames, at another size, rate, and format", async () => {
  // A text on top means that nothing can be copied as it is.
  const overlay: NewTrack = {
    role: "overlay",
    clips: [{ type: "text", text: ".", startMs: 0, durationMs: 12_000, style: { size: 0.01 } }],
  };
  const id = await project([cuts(film), overlay], { width: 480, height: 270 });
  const [webm, gif, part] = await Promise.all([
    exported(id, { format: "webm", resolution: 360, quality: "small" }),
    exported(id, { format: "gif", startMs: 1000, endMs: 3000 }),
    exported(id, { format: "mp4", startMs: 6000, endMs: 8000, fps: 60 }),
  ]);
  // One person's exports wait for each other, so that imports get their turn.
  const { jobs } = server.services;
  const runs = await Promise.all([webm, gif, part].map((e) => jobs.get(e.jobId, ana.userId)));
  runs.sort((a, b) => +a.startedAt! - +b.startedAt!);
  for (const i of [1, 2])
    expect(+runs[i]!.startedAt!).toBeGreaterThanOrEqual(+runs[i - 1]!.finishedAt!);
  expect(webm.info.video).toMatchObject({ codec: "vp9", width: 640, height: 360 });
  expect(webm.info.audio?.codec).toBe("opus");
  expect(await frameNumbers(webm.path)).toEqual(cutFrames);
  inSync(await beepsOff(webm.path, cutBeeps), 10);
  expect(gif.info).toMatchObject({ kind: "video", format: "gif", audio: null });
  expect(await frameNumbers(gif.path)).toEqual(
    Array.from({ length: 30 }, (_, i) => cutFrames[30 + 2 * i]),
  );
  // Twice the frame rate: a fast clip shows every frame, a slow one shows each four times.
  expect(part.info.video?.fps).toBe(60);
  expect(await frameNumbers(part.path)).toEqual([...count(660, 60), ...count(165, 60, 0.25)]);
}, 60_000);

const colourLabels = (path: string) => {
  const entries = ["-show_entries", "stream=color_space,color_transfer,color_primaries"];
  const args = ["-v", "error", "-select_streams", "v", ...entries, "-of", "csv=p=0", path];
  return execFileSync(server.services.config.FFPROBE_PATH, args).toString().trim();
};

test("every player is told which colours the video has", async () => {
  const id = await project([cuts(film)], { width: 480, height: 270 });
  for (const format of ["mp4", "webm"]) {
    const { path } = await exported(id, { format, endMs: 500 });
    expect(colourLabels(path)).toBe("bt709,bt709,bt709");
  }
}, 60_000);

/** Exports once with this encoder in the graphics chip. Says if software made the video instead. */
async function exportedWith(chip: Chip | null) {
  const { jobs } = server.services;
  const useChip = (encoder: Chip | null) =>
    jobs.handle("export", (job) => runExport(server.services, job, Promise.resolve(encoder)));
  const id = await project([cuts(film)], { width: 480, height: 270 });
  useChip(chip);
  const { path, info } = await exported(id, { format: "mp4", quality: "high" }).finally(() =>
    registerMediaJobs(server.services),
  );
  // Our software encoder signs its work.
  return { path, info, software: readFileSync(path).includes("x264 - core") };
}

test("the graphics chip makes the same frames, sound, and colours", async (context) => {
  const chip = await findChip(server.services.ffmpeg, "proven");
  if (!chip) return context.skip("This machine has no video encoder.");
  const { path, info, software } = await exportedWith(chip);
  expect(software).toBe(false);
  expect(info.video).toMatchObject({ codec: "h264", width: 480, height: 270, rate: "30/1" });
  expect(await frameNumbers(path)).toEqual(cutFrames);
  inSync(await beepsOff(path, cutBeeps), 10);
  expect(colourLabels(path)).toBe("bt709,bt709,bt709");
}, 60_000);

test("software takes over when the graphics chip fails", async () => {
  const missing = process.platform === "darwin" ? "h264_nvenc" : "h264_videotoolbox";
  const { path, software } = await exportedWith(missing);
  expect(software).toBe(true);
  expect(await frameNumbers(path)).toEqual(cutFrames);
}, 60_000);

/**
 * Exports with a stand-in for the chip's encoder, so that this runs on every machine. Its pictures
 * are worse than those of software, which shows when any of them end up in the result.
 * `others`: what the stand-in does for every part but the first, once the first is finished.
 */
async function exportedWithStandIn(
  others: string,
  run: Parameters<typeof server.services.jobs.handle>[1],
) {
  const { config, jobs } = server.services;
  const real = config.FFMPEG_PATH;
  const [script, left] = [join(dir, "stand-in"), join(dir, "left-over")];
  writeFileSync(left, "");
  writeFileSync(
    script,
    `#!/bin/sh
for out; do :; done
folder=$(dirname "$out")
case "$out" in
  */part-0-*-h264_videotoolbox.*) ;;
  */part-*-h264_videotoolbox.*)
    until ls "$folder"/part-0-*-h264_videotoolbox.mp4 >/dev/null 2>&1; do sleep 0.1; done
    ${others} ;;
  */part-*) ls "$folder" | grep h264_videotoolbox >> "${left}" ;;
esac
count=$#
while [ $count -gt 0 ]; do
  case "$1" in
    h264_videotoolbox) set -- "$@" libx264 -preset ultrafast ;;
    -q:v) shift; count=$((count - 1)); set -- "$@" -crf 45 ;;
    *) set -- "$@" "$1" ;;
  esac
  shift
  count=$((count - 1))
done
exec "${real}" "$@"
`,
    { mode: 0o755 },
  );
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const settings = { format: "mp4", quality: "high" };
  config.HARDWARE_ENCODING = "off";
  try {
    registerMediaJobs(server.services);
    const software = await exported(id, settings);
    config.FFMPEG_PATH = script;
    jobs.handle("export", run);
    const mixed = await exported(id, settings);
    return {
      mixed: await pictureHash(mixed.path),
      software: await pictureHash(software.path),
      left,
    };
  } finally {
    Object.assign(config, { FFMPEG_PATH: real, HARDWARE_ENCODING: "proven" });
    registerMediaJobs(server.services);
  }
}
const pictureHash = async (path: string) =>
  (
    await server.services.ffmpeg.run(["-i", path, "-map", "0:v", "-f", "md5", "pipe:1"])
  ).stdout.toString();
const STAND_IN = Promise.resolve<Chip>("h264_videotoolbox");

test("a graphics chip that fails halfway leaves nothing in the video or on the disk", async () => {
  const { mixed, software, left } = await exportedWithStandIn("exit 1", (job) =>
    runExport(server.services, job, STAND_IN),
  );
  expect(mixed).toBe(software);
  expect(readFileSync(left, "utf8")).toBe("");
}, 60_000);

test("an export that began with a graphics chip can go on without one", async () => {
  const works: string[][] = [];
  const { mixed, software } = await exportedWithStandIn("exec sleep 60", async (context) => {
    const work = join(server.services.config.DATA_DIR, "work", `export-${context.job.id}`);
    const files = () => (existsSync(work) ? readdirSync(work) : []);
    const finished = () => files().filter((f) => /^part-0-\d+-h264_videotoolbox\.mp4$/.test(f));
    works.push(finished());
    if (works.length > 1) return runExport(server.services, context, Promise.resolve(null));
    const stop = new AbortController();
    const first = runExport(server.services, { ...context, signal: stop.signal }, STAND_IN);
    const stopped = until(async () => finished().length).then(() => stop.abort(new Error("stop")));
    return (await Promise.all([first, stopped]))[0];
  });
  // The second try found a part that the chip had made.
  expect(works.map((parts) => parts.length)).toEqual([0, 1]);
  expect(mixed).toBe(software);
}, 60_000);

test("a kind of graphics chip that nobody has tested is used only when asked for", async () => {
  // A machine where everything but Apple's encoder works.
  const run = async (args: string[]) => {
    if (args.includes("h264_videotoolbox")) throw new Error("No such encoder");
    return { stdout: Buffer.alloc(0), log: "" };
  };
  expect(server.services.config.HARDWARE_ENCODING).toBe("proven");
  expect(await findChip({ run }, "proven")).toBe(null);
  expect(await findChip({ run }, "all")).toBe("h264_nvenc");
  expect(await findChip({ run }, "off")).toBe(null);
});

test("the graphics chip is used only where it is faster", () => {
  const worth = (format: "mp4" | "webm", quality: "standard" | "high", height: number) =>
    isWorthChip(ExportSettings.parse({ format, quality }), { width: (height * 16) / 9, height });
  expect(worth("mp4", "standard", 1080)).toBe(false);
  expect(worth("mp4", "high", 1080)).toBe(true);
  expect(worth("mp4", "standard", 2160)).toBe(true);
  expect(worth("webm", "high", 2160)).toBe(false);
});

test("a video inside a graphic has the colours of a video", async () => {
  // Without a note about its colours, as many files are.
  const green = ["-f", "lavfi", "-i", "color=0x20c040:s=1280x720:d=1", "-pix_fmt", "yuv420p"];
  const assetId = await importFile("green.mp4", "video/mp4", green);
  const middle = async (clip: WithoutId<ClipInput>) => {
    const id = await project([{ role: "main", clips: [clip] }], { width: 640, height: 360 });
    const { path } = await exported(id, { format: "png", startMs: 500 });
    const { stdout } = await server.services.ffmpeg.run([
      ...["-i", path, "-vf", "crop=2:2:320:180,format=rgb24", "-f", "rawvideo", "pipe:1"],
    ]);
    return [...stdout.subarray(0, 3)];
  };
  const time = { startMs: 0, durationMs: 1000 };
  const graphic = {
    template: "photo",
    theme: "signal",
    variant: "full",
    content: { image: assetId },
  };
  const [clip, photo] = [
    await middle({ type: "video", assetId, ...time }),
    await middle({ type: "graphic", graphic, ...time }),
  ];
  for (let i = 0; i < 3; i++) expect(Math.abs(clip[i]! - photo[i]!)).toBeLessThan(6);
}, 60_000);

test("a see-through background shows the same in every frame", async () => {
  const clip = { type: "text", text: ".", startMs: 0, durationMs: 2000 } as const;
  const id = await project([{ role: "overlay", clips: [clip] }], {
    ...{ width: 480, height: 270, background: "#ff000080" },
  });
  const corner = async (settings: object, before: string[] = []) => {
    const { path } = await exported(id, { ...settings });
    const { stdout } = await server.services.ffmpeg.run([
      ...[...before, "-i", path, "-vf", "crop=2:2:0:0,format=rgba", "-frames:v", "1"],
      ...["-f", "rawvideo", "pipe:1"],
    ]);
    return [...stdout.subarray(0, 4)];
  };
  // Half of the red, because a video has black behind it.
  const [red] = await corner({ format: "mp4" }, ["-ss", "1.5"]);
  expect(Math.abs(red! - 128)).toBeLessThan(4);
  expect(await corner({ format: "png", startMs: 1500 })).toEqual([255, 0, 0, 128]);
}, 60_000);

test("a held note starts on time and stays even when it is played faster or slower", async () => {
  const note = ["-f", "lavfi", "-i", "sine=f=110:r=48000:d=12"];
  const assetId = await importFile("note.wav", "audio/wav", note);
  // The first one plays from the very beginning of its file.
  const clips = [0.25, 0.5, 1.5, 3].map((speed, i) => ({
    ...{ type: "audio" as const, assetId, startMs: i * 2000, durationMs: 2000, speed },
    inMs: i && 1000,
  }));
  const id = await project([{ role: "music", kind: "audio", clips }]);
  const { path } = await exported(id, { format: "wav" });
  const { stdout } = await server.services.ffmpeg.run([
    ...["-i", path, "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"],
  ]);
  // Four waves at a time, away from the cuts, but with the very start.
  const size = Math.round((4 * 48_000) / 110);
  const levels: number[] = [];
  for (let at = 0; at + size <= stdout.length / 4; at += size) {
    const ms = (at / 48) % 2000;
    if ((at && ms < 50) || ms > 1900) continue;
    let power = 0;
    for (let i = at; i < at + size; i++) power += stdout.readFloatLE(i * 4) ** 2;
    levels.push(10 * Math.log10(power / size));
  }
  const [first, ...rest] = levels;
  expect(Math.max(...rest) - Math.min(...rest)).toBeLessThan(1);
  // The change of speed rises out of the silence before the file, but it does not leave a hole.
  expect(rest[0]! - first!).toBeLessThan(5);
}, 60_000);

test("knows about how much room an export takes", async () => {
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const { doc } = await server.services.projects.get(id, ana.userId);
  const settings = ExportSettings.parse({ format: "wav" });
  // Twelve seconds of two channels with two bytes each.
  expect(expectedBytes(planExport(doc, settings), settings)).toBe(12 * 48_000 * 4);
});

test("room for a new export is what the unfinished ones leave", async () => {
  const { assets, config, projects } = server.services;
  const id = await project(
    [{ role: "main", clips: [{ type: "video", assetId: film, startMs: 0, durationMs: 40_000 }] }],
    { width: 3840, height: 2160 },
  );
  const { doc } = await projects.get(id, ana.userId);
  const settings = ExportSettings.parse({ format: "mp4" });
  const bytes = expectedBytes(planExport(doc, settings), settings);
  const ask = () => ana("POST", `/api/projects/${id}/exports`, settings);
  const cancel = async (job: string) => {
    await ana("POST", `/api/jobs/${job}/cancel`);
    await until(async () => (await ana("GET", `/api/jobs/${job}`)).body.status === "cancelled");
  };
  const usual = config.STORAGE_LIMIT_GB;
  config.STORAGE_LIMIT_GB = ((await assets.usedBytes(ana.userId)) + 1.5 * bytes) / 1024 ** 3;
  try {
    const first = await ask();
    expect(first.status).toBe(201);
    expect((await ask()).body.error.code).toBe("storage_full");
    await cancel(first.body.id);
    const again = await ask();
    expect(again.status).toBe(201);
    await cancel(again.body.id);
  } finally {
    config.STORAGE_LIMIT_GB = usual;
  }
}, 60_000);

test("large frames get fewer threads when memory is short", () => {
  const [hd, large] = [
    { width: 1920, height: 1080 },
    { width: 7680, height: 4320 },
  ];
  expect(renderThreads(hd, 64e9)).toBe(mostThreads());
  expect(renderThreads(large, 8e9)).toBe(1);
  expect(renderThreads(hd, 1e9)).toBe(1);
  expect(() => renderThreads(large, 4e9)).toThrow("too little free memory");
});

test("an export waits until there is memory for it", async () => {
  const hd = { width: 1920, height: 1080 };
  const looks = [1e8, 64e9];
  const onWait = vi.fn();
  const { signal } = new AbortController();
  const { threads, done } = await threadsWhenFree(hd, {
    ...{ signal, onWait, free: () => looks.shift()! },
  });
  done();
  expect(threads).toBe(mostThreads());
  expect(onWait).toHaveBeenCalledTimes(1);
  // No machine has this much, so it says so at once.
  const wall = { width: 1_000_000, height: 1_000_000 };
  await expect(threadsWhenFree(wall, { signal, onWait })).rejects.toThrow("too little free memory");
  expect(onWait).toHaveBeenCalledTimes(1);
}, 20_000);

test("an export waits long only for the memory of another export", async () => {
  const hd = { width: 1920, height: 1080 };
  const { signal } = new AbortController();
  vi.useFakeTimers({ toFake: ["Date"] });
  /** Never enough, looked at after each of these minutes. Gives how often it went on waiting. */
  const waits = async (...minutes: number[]) => {
    const [start, onWait] = [Date.now(), vi.fn()];
    const free = () => {
      vi.setSystemTime(start + minutes.shift()! * 60_000);
      return 1e8;
    };
    await expect(threadsWhenFree(hd, { signal, onWait, free })).rejects.toThrow("Choose a smaller");
    return onWait.mock.calls.length;
  };
  try {
    expect(await waits(0.9, 1.1)).toBe(1);
    const other = await threadsWhenFree(hd, { signal, onWait: vi.fn(), free: () => 64e9 });
    expect(await waits(9, 10.1).finally(other.done)).toBe(1);
    expect(await waits(1.1)).toBe(0);
  } finally {
    vi.useRealTimers();
  }
}, 20_000);

test("two exports that begin together share the memory", async () => {
  const hd = { width: 1920, height: 1080 };
  const { signal } = new AbortController();
  // Just enough for the first to use every thread it may.
  const most = mostThreads();
  let free = 1e9;
  while (renderThreads(hd, free) < most || free < 2e9) free += 1e8;
  const ask = () => threadsWhenFree(hd, { signal, onWait: vi.fn(), free: () => free });
  const [first, second] = [await ask(), await ask()];
  // Others wait for this memory until it is given back.
  first.done();
  second.done();
  expect(first.threads).toBe(most);
  expect(second.threads).toBe(Math.max(1, Math.floor(most / 2)));
  const after = await ask();
  expect(after.threads).toBe(first.threads);
  after.done();
}, 20_000);

test("a green wall is gone from the export, also when the film fills the frame", async () => {
  // A gray square in front of green, as large as the project, so that nothing else asks for drawing.
  const film = await importFile("green.mp4", "video/mp4", [
    ...["-f", "lavfi", "-i", "color=0x12a53d:s=320x180:r=30:d=1"],
    ...["-vf", "drawbox=x=120:y=50:w=80:h=80:color=0x828282:t=fill,format=yuv420p"],
    ...["-c:v", "libx264", "-crf", "12"],
  ]);
  const clip = { type: "video", assetId: film, startMs: 0, durationMs: 1000 } as const;
  const canvas = { width: 320, height: 180, fps: 30 as const, background: "#c02080" };
  const id = await project([{ role: "main", clips: [{ ...clip, removeColor: {} }] }], canvas);
  const { path } = await exported(id, { format: "mp4", quality: "high" });
  const { stdout } = await server.services.ffmpeg.run([
    ...["-i", path, "-vf", "scale=320:180:out_range=pc,format=rgb24", "-frames:v", "1"],
    ...["-f", "rawvideo", "pipe:1"],
  ]);
  const at = (x: number, y: number) => [
    ...stdout.subarray((y * 320 + x) * 3, (y * 320 + x) * 3 + 3),
  ];
  const off = (found: number[], wanted: number[]) =>
    Math.max(...found.map((v, i) => Math.abs(v - wanted[i]!)));
  expect(off(at(40, 40), [0xc0, 0x20, 0x80]), String(at(40, 40))).toBeLessThan(12);
  expect(off(at(160, 90), [0x82, 0x82, 0x82]), String(at(160, 90))).toBeLessThan(12);
}, 30_000);

test("see-through videos stay see-through, from import to export", async () => {
  const { ffmpeg, assets, config } = server.services;
  // Red on the right. The left is see-through, with green hidden in it.
  const half = "color=red:s=320x180:r=30:d=1,format=rgba,geq=r='255*gt(X,159)':g='255*lt(X,160)'";
  const source = ["-f", "lavfi", "-i", `${half}:b=0:a='255*gt(X,159)'`];
  const colours = async (path: string, before: string[] = []) => {
    const at = [
      "scale=out_range=pc,format=rgba,crop=2:2:x=iw/4:y=ih/2",
      "crop=2:2:x=iw*3/4:y=ih/2",
    ];
    const split = `[0:v]split[a][b];[a]${at[0]}[c];[b]format=rgba,${at[1]}[d];[c][d]hstack`;
    const { stdout } = await ffmpeg.run([
      ...[...before, "-i", path, "-filter_complex", split, "-frames:v", "1"],
      ...["-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"],
    ]);
    return [[...stdout.subarray(0, 4)], [...stdout.subarray(8, 12)]];
  };
  const near = (found: number[][], wanted: number[][]) => {
    const off = found.flat().map((value, i) => Math.abs(value - wanted.flat()[i]!));
    expect(Math.max(...off), JSON.stringify(found)).toBeLessThan(12);
  };
  const [red, blue, white] = [
    [255, 0, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 255, 255],
  ];
  const webm = [
    "-pix_fmt",
    "yuva420p",
    "-auto-alt-ref",
    "0",
    "-b:v",
    "1M",
    "-deadline",
    "realtime",
  ];
  const files = await Promise.all([
    importFile("vp9.webm", "video/webm", [...source, "-c:v", "libvpx-vp9", ...webm]),
    importFile("vp8.webm", "video/webm", [...source, "-c:v", "libvpx", ...webm]),
    importFile("sting.mov", "video/quicktime", [...source, "-c:v", "qtrle", "-pix_fmt", "argb"]),
  ]);
  for (const assetId of files) {
    const asset = await until(async () => {
      const now = await assets.get(assetId, ana.userId);
      return now.files.strip ? now : null;
    }, 30_000);
    const stored = (name: "proxy" | "thumb" | "strip") =>
      join(config.DATA_DIR, "files", asset.files[name]!);
    expect((await ffmpeg.probe(stored("proxy"))).mimes).toContain("video/webm");
    const sent = await server.app.request(`/api/assets/${assetId}/files/proxy`, {
      headers: { cookie: ana.cookie },
    });
    expect(sent.headers.get("content-type")).toBe("video/webm");
    await sent.body?.cancel();
    const [hidden] = await colours(stored("proxy"), ["-c:v", "libvpx-vp9"]);
    expect(hidden![3]).toBeLessThan(5);
    near(await colours(stored("thumb")), [white!, red!]);

    // Once at its own size, where nothing else would need drawing, and once made larger.
    for (const [width, height] of [
      [320, 180],
      [640, 360],
    ]) {
      const clip = { type: "video" as const, assetId, startMs: 0, durationMs: 500 };
      const canvas = { width, height, background: "#0000ff" };
      const id = await project([{ role: "main", clips: [clip] }], canvas);
      near(await colours((await exported(id, { format: "mp4" })).path), [blue!, red!]);
    }
  }
}, 60_000);

test("sound files: volume, fades, ducking, and loudness", async () => {
  const id = await project([
    {
      role: "voice",
      kind: "audio",
      clips: [{ type: "audio", assetId: film, startMs: 4000, durationMs: 4000, inMs: 0 }],
    },
    {
      role: "music",
      kind: "audio",
      clips: [
        { type: "audio", assetId: song, startMs: 0, durationMs: 6500, inMs: 0, fadeInMs: 1000 },
        // The same song played on after a split, then a jump in it.
        { type: "audio", assetId: song, startMs: 6500, durationMs: 3500, inMs: 6500 },
        { type: "audio", assetId: song, startMs: 10_000, durationMs: 2000, inMs: 20_000 },
      ],
    },
  ]);
  const { ffmpeg } = server.services;
  const raw = await exported(id, { format: "wav", evenLoudness: false });
  expect(raw.info.durationMs).toBe(12_000);
  const { stdout } = await ffmpeg.run([
    ...["-i", raw.path, "-af", "lowpass=f=500:p=2,pan=mono|c0=c0", "-f", "f32le", "pipe:1"],
  ]);
  const level = (fromMs: number, toMs: number) => {
    let loudest = 0;
    for (let i = fromMs * 48; i < toMs * 48; i++) {
      loudest = Math.max(loudest, Math.abs(stdout.readFloatLE(i * 4)));
    }
    return loudest;
  };
  const full = level(2000, 3000);
  // The song has one channel. It is as loud on two.
  expect(full).toBeCloseTo(0.12, 2);
  expect(level(0, 100) / full).toBeLessThan(0.2);
  expect(level(450, 500) / full).toBeCloseTo(Math.SQRT1_2, 1);
  expect(20 * Math.log10(level(5100, 5900) / full)).toBeCloseTo(-14, 0);
  expect(level(9000, 9900) / full).toBeCloseTo(1, 1);
  // No click or hole where the song was split.
  expect(level(6490, 6510)).toBeCloseTo(level(6400, 6450), 2);

  // A jump to a place that sounds the same, as when music repeats, has no dip.
  for (let ms = 9980; ms < 10_020; ms += 2) expect(level(ms, ms + 2) / full).toBeGreaterThan(0.95);

  const loud = await exported(id, { format: "mp3" });
  expect(loud.info.audio?.codec).toBe("mp3");
  const { lufs, truePeakDb } = await ffmpeg.loudness(loud.path);
  expect(Math.abs(lufs + 14)).toBeLessThan(0.5);
  expect(truePeakDb).toBeLessThanOrEqual(-0.9);
}, 60_000);

test("noise alone is not made as loud as a voice or music", async () => {
  const noise = await importFile("rain.wav", "audio/wav", [
    ...["-f", "lavfi", "-i", "anoisesrc=c=pink:d=6:a=0.02:seed=1"],
  ]);
  const clip = { type: "audio", startMs: 0, durationMs: 6000, inMs: 0 } as const;
  const rain = { role: "sfx", kind: "audio", clips: [{ ...clip, assetId: noise }] };
  const music = { role: "music", kind: "audio", clips: [{ ...clip, assetId: song }] };
  const { ffmpeg } = server.services;
  const lufs = async (tracks: NewTrack[], settings = {}) => {
    const { path } = await exported(await project(tracks), { format: "wav", ...settings });
    return (await ffmpeg.loudness(path)).lufs;
  };
  const asItIs = await lufs([rain], { evenLoudness: false });
  expect(asItIs).toBeLessThan(-30);
  expect(await lufs([rain])).toBeCloseTo(asItIs, 0);
  expect(await lufs([rain, music])).toBeCloseTo(-14, 0);
}, 60_000);

test("a picture is the frame that the preview shows, and no size is refused too late", async () => {
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const { doc } = await server.services.projects.get(id, ana.userId);
  const frame = (startMs: number) =>
    planExport(doc, ExportSettings.parse({ format: "png", startMs })).from;
  // Frame 31 begins at 1033.3 ms, and the editor rounds that to 1033.
  expect([1000, 1020, 1032, 1033, 1034].map(frame)).toEqual([30, 30, 30, 31, 31]);

  const sized = (width: number, height: number, resolution: number) =>
    planExport(
      { ...doc, canvas: { ...doc.canvas, width, height } },
      ExportSettings.parse({ format: "mp4", resolution }),
    ).size;
  expect(sized(64, 64, 64)).toEqual({ width: 64, height: 64 });
  expect(() => sized(1920, 100, 1080)).toThrow("That is too large. Pick a smaller size.");
});

test("a short part needs only the files near it", async () => {
  const { assets } = server.services;
  const lost = await assets.create({
    ...{ ownerId: ana.userId, status: "failed", source: "upload" },
    ...{ kind: "video", name: "lost.mp4", mime: "video/mp4" },
  });
  const near = { type: "video", assetId: film, startMs: 0, durationMs: 2000 } as const;
  const far = { type: "video", assetId: lost.id, startMs: 20_000, durationMs: 2000 } as const;
  const id = await project([{ role: "main", clips: [near, far] }], { width: 480, height: 270 });
  const { path } = await exported(id, { format: "mp4", endMs: 1000 });
  expect(await frameNumbers(path)).toEqual(Array.from({ length: 30 }, (_, i) => i));
  const whole = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4" });
  expect([whole.status, whole.body.error.code]).toEqual([422, "missing_file"]);

  const music = { type: "audio", assetId: lost.id, startMs: 0, durationMs: 2000 } as const;
  const silent = { role: "music", kind: "audio", muted: true, clips: [music] };
  const quiet = await project([{ role: "main", clips: [near] }, silent], {
    width: 480,
    height: 270,
  });
  await exported(quiet, { format: "png" });
}, 60_000);

test("a still picture, and captions as files", async () => {
  const words = [
    { text: "Hello", startMs: 0, endMs: 400 },
    { text: "<you>\n\n", startMs: 500, endMs: 900 },
  ];
  const id = await project(
    [
      cuts(film),
      { role: "captions", clips: [{ type: "caption", startMs: 1500, durationMs: 1000, words }] },
    ],
    { width: 480, height: 270 },
  );
  const still = await exported(id, { format: "png", startMs: 1000 });
  expect(still.asset).toMatchObject({ kind: "image", mime: "image/png", width: 480, height: 270 });
  expect(await frameNumbers(still.path)).toEqual([30]);
  const srt = await ana("GET", `/api/projects/${id}/captions/srt`);
  expect(srt.body).toBe("1\n00:00:01,500 --> 00:00:02,500\nHello <you>\n");
  // Fifteen words in one clip become two subtitles.
  const talk = Array.from({ length: 15 }, (_, i) => ({
    ...{ text: `w${i}`, startMs: i * 100, endMs: i * 100 + 90 },
  }));
  const long = await project([
    { role: "captions", clips: [{ type: "caption", startMs: 0, durationMs: 1500, words: talk }] },
  ]);
  expect((await ana("GET", `/api/projects/${long}/captions/srt`)).body).toBe(
    "1\n00:00:00,000 --> 00:00:00,800\nw0 w1 w2 w3 w4 w5 w6 w7\n\n" +
      "2\n00:00:00,800 --> 00:00:01,500\nw8 w9 w10 w11 w12 w13 w14\n",
  );
  const vtt = await ana("GET", `/api/projects/${id}/captions/vtt?startMs=1000&endMs=2000`);
  expect(vtt.body).toBe("WEBVTT\n\n00:00:00.500 --> 00:00:01.000\nHello &lt;you&gt;\n");
}, 60_000);

test("an image inside a graphic is in the export", async () => {
  const green = ["-f", "lavfi", "-i", "color=lime:s=90x300", "-frames:v", "1"];
  const image = await importFile("tall.png", "image/png", green);
  const graphic = { template: "title", theme: "signal", content: { title: "Hi", image } };
  const id = await project(
    [{ role: "overlay", clips: [{ type: "graphic", startMs: 0, durationMs: 3000, graphic }] }],
    { width: 480, height: 270 },
  );
  const { path } = await exported(id, { format: "png", startMs: 1500 });
  const { stdout } = await server.services.ffmpeg.run([
    ...["-i", path, "-vf", "scale=1:1:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
  ]);
  const [red, lime] = stdout;
  expect(lime! - red!).toBeGreaterThan(40);
}, 60_000);

test("a cover is the chosen moment with a title on it, and nothing in the project changes", async () => {
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const before = (await ana("GET", `/api/projects/${id}`)).body;
  const bytes = async (settings: object) => {
    const { path } = await exported(id, { format: "png", startMs: 1000, ...settings });
    return readFileSync(path);
  };
  const [plain, bare, titled] = await Promise.all([
    bytes({}),
    bytes({ cover: "" }),
    bytes({ cover: "Why rivers bend" }),
  ]);
  expect(bare.equals(plain)).toBe(true);
  expect(titled.equals(plain)).toBe(false);
  expect((await ana("GET", `/api/projects/${id}`)).body).toEqual(before);
  const long = { format: "png", cover: "x".repeat(61) };
  expect((await ana("POST", `/api/projects/${id}/exports`, long)).status).toBe(400);
}, 60_000);

test("keeps to the project as it was, and refuses what cannot work", async () => {
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const asked = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4", endMs: 1000 });
  await commit(id, [{ type: "project.update", canvas: { width: 270, height: 480 } }]);
  await until(async () => (await ana("GET", `/api/jobs/${asked.body.id}`)).body.finishedAt, 30_000);
  const [entry] = (await ana("GET", `/api/projects/${id}/exports`)).body;
  expect(entry).toMatchObject({ status: "succeeded", settings: { format: "mp4", endMs: 1000 } });
  expect((await ana("GET", `/api/assets/${entry.assetId}`)).body.width).toBe(480);

  const bob = await server.signUp("bob");
  expect((await bob("GET", `/api/projects/${id}/exports`)).status).toBe(404);
  expect((await bob("GET", `/api/projects/${id}/captions/srt`)).status).toBe(404);
  expect((await bob("POST", `/api/projects/${id}/exports`, { format: "mp4" })).status).toBe(404);
  const empty = await project([]);
  expect((await ana("POST", `/api/projects/${empty}/exports`, { format: "mp4" })).status).toBe(422);
  expect((await ana("GET", `/api/projects/${id}/captions/srt`)).status).toBe(422);

  const minute = { type: "text", text: "Hi", startMs: 0, durationMs: 61_000 } as const;
  const long = await project([{ role: "overlay", clips: [minute] }]);
  const gif = await ana("POST", `/api/projects/${long}/exports`, { format: "gif" });
  expect([gif.status, gif.body.error.code]).toEqual([422, "too_long"]);

  const { config } = server.services;
  const usual = config.STORAGE_LIMIT_GB;
  config.STORAGE_LIMIT_GB = 1e-6;
  const full = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4" });
  config.STORAGE_LIMIT_GB = usual;
  expect([full.status, full.body.error.code]).toEqual([413, "storage_full"]);
}, 60_000);

test("a second try goes on from the finished parts", async () => {
  const { ffmpeg, config } = server.services;
  const run = ffmpeg.run.bind(ffmpeg);
  const seen: string[][] = [];
  const spy = vi.spyOn(ffmpeg, "run").mockImplementation(async (args, options) => {
    const list = args.find((arg) => arg.endsWith("parts.txt"));
    if (list?.startsWith(config.DATA_DIR)) {
      const parts = readdirSync(dirname(list)).filter((name) => name.startsWith("part-"));
      seen.push(parts.map((name) => `${name} ${statSync(join(dirname(list), name)).mtimeMs}`));
      if (seen.length === 1) throw new FfmpegError("disk trouble");
    }
    return run(args, options);
  });
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const { path } = await exported(id, { format: "mp4" });
  spy.mockRestore();
  expect(await frameNumbers(path)).toEqual(cutFrames);
  expect(seen).toHaveLength(2);
  expect(seen[0]!.length).toBeGreaterThan(1);
  expect(seen[1]).toEqual(seen[0]);
}, 60_000);

test("an export that fills the disk gives the room back", async () => {
  const { ffmpeg, config } = server.services;
  const run = ffmpeg.run.bind(ffmpeg);
  let work = "";
  const spy = vi.spyOn(ffmpeg, "run").mockImplementation(async (args, options) => {
    const list = args.find((arg) => arg.endsWith("parts.txt"));
    if (!list?.startsWith(config.DATA_DIR)) return run(args, options);
    work = dirname(list);
    expect(readdirSync(work).some((name) => name.startsWith("part-"))).toBe(true);
    throw new FfmpegError("No space left on device", "disk-full");
  });
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const { body: job } = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4" });
  const error = await until(async () => (await ana("GET", `/api/jobs/${job.id}`)).body.error);
  const left = existsSync(work);
  await ana("POST", `/api/jobs/${job.id}/cancel`);
  spy.mockRestore();
  expect(error).toBe("The server has run out of disk space. Try again later.");
  expect([work.includes(job.id), left]).toEqual([true, false]);
}, 60_000);

test("a part that is not finished leaves no file", async () => {
  const { config, projects } = server.services;
  const minute = { type: "text", text: "Hi", startMs: 0, durationMs: 60_000 } as const;
  const id = await project([{ role: "overlay", clips: [minute] }]);
  const { doc } = await projects.get(id, ana.userId);
  const folder = join(dir, "parts");
  mkdirSync(folder);
  const stop = new AbortController();
  let begun = 0;
  const work = {
    programs: { FFMPEG_PATH: config.FFMPEG_PATH, FFPROBE_PATH: config.FFPROBE_PATH },
    ...{ doc, files: {}, size: { width: 320, height: 180 }, fps: 30, encoder: ["-c:v", "mjpeg"] },
  };
  const parts = [{ from: 0, to: 1800, path: join(folder, "part.mp4") }];
  const rendering = renderParts(work, parts, {
    ...{ signal: stop.signal, threads: 1 },
    onFrames: () => {
      begun ||= readdirSync(folder).length;
      if (begun) stop.abort("cancelled");
    },
  });
  await expect(rendering).rejects.toBe("cancelled");
  expect(begun).toBe(1);
  expect(readdirSync(folder)).toEqual([]);
}, 60_000);

const ffmpegProcesses = () =>
  execFileSync("ps", ["-eo", "args"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes("ffmpeg") && line.includes(server.services.config.DATA_DIR))
    // The film may still be getting its previews.
    .filter((line) => !line.includes("/ingest-"));

test("cancel stops everything within a second and leaves nothing behind", async () => {
  const id = await project(
    [{ role: "main", clips: [{ type: "video", assetId: film, startMs: 0, durationMs: 40_000 }] }],
    { width: 1920, height: 1080 },
  );
  const { body: job } = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4" });
  await until(async () => (await ana("GET", `/api/jobs/${job.id}`)).body.progress > 0.01, 30_000);
  expect(ffmpegProcesses().length).toBeGreaterThan(0);
  const asked = Date.now();
  await ana("POST", `/api/jobs/${job.id}/cancel`);
  await until(async () => (await ana("GET", `/api/jobs/${job.id}`)).body.status === "cancelled");
  expect(Date.now() - asked).toBeLessThan(1000);
  expect(ffmpegProcesses()).toEqual([]);
  const work = join(server.services.config.DATA_DIR, "work");
  await until(async () => !readdirSync(work).includes(`export-${job.id}`));
}, 60_000);

test("a cancelled export can run again, until its saved project is swept away", async () => {
  const { services } = server;
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const { body: job } = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4" });
  const ended = () =>
    until(async () => {
      const now = (await ana("GET", `/api/jobs/${job.id}`)).body;
      return now.finishedAt && now;
    }, 30_000);
  const snapshot = (await services.jobs.get(job.id, ana.userId)).payload.snapshot as string;
  await ana("POST", `/api/jobs/${job.id}/cancel`);
  expect((await ended()).status).toBe("cancelled");
  await forgetSnapshots(services, new Date(Date.now() - 60_000));
  expect((await ana("POST", `/api/jobs/${job.id}/retry`)).status).toBe(200);
  expect((await ended()).status).toBe("succeeded");
  await forgetSnapshots(services, new Date(0));
  expect(await services.storage.size(snapshot)).toBeNull();

  const { body: other } = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4" });
  await ana("POST", `/api/jobs/${other.id}/cancel`);
  await until(async () => (await ana("GET", `/api/jobs/${other.id}`)).body.finishedAt);
  await forgetSnapshots(services, new Date(Date.now() + 60_000));
  await ana("POST", `/api/jobs/${other.id}/retry`);
  const late = await until(async () => {
    const now = (await ana("GET", `/api/jobs/${other.id}`)).body;
    return now.finishedAt && now;
  });
  expect([late.status, late.error]).toEqual(["failed", "This export is too old. Start a new one."]);
}, 60_000);

test("a file is cut and exported before it has a preview", async () => {
  const previews = "asset.ingest.previews";
  const free = await fillPlaces(server, ana.userId, previews, previews);
  try {
    const early = await importFile("early.mp4", "video/mp4", numbered("30", 40));
    const id = await project([cuts(early)], { width: 480, height: 270 });
    const { path } = await exported(id, { format: "mp4", quality: "high" });
    expect(await frameNumbers(path)).toEqual(cutFrames);
    const { files } = await server.services.assets.get(early, ana.userId);
    expect(files).not.toHaveProperty("proxy");
  } finally {
    await free();
  }
}, 60_000);

test("an export that was finished when the server stopped is not made again", async () => {
  const { storage, jobs, ffmpeg, database, config } = server.services;
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const enqueue = jobs.enqueue.bind(jobs);
  let tries = 0;
  const queueing = vi.spyOn(jobs, "enqueue").mockImplementation(async (input, tx) => {
    // The asset is there, and the job is not done yet. With `tx` it is the same call, further in.
    if (!tx && input.type === "asset.ingest" && ++tries === 1) throw new Error("It stopped here.");
    return enqueue(input, tx);
  });
  const storing = vi.spyOn(storage, "putFile");
  const probing = vi.spyOn(ffmpeg, "probe");
  try {
    const { jobId, asset, path } = await exported(id, { format: "png" });
    expect(tries).toBe(2);
    const stored = storing.mock.calls.map(([key]) => key);
    expect(stored.filter((key) => key === `exports/${jobId}/original`)).toHaveLength(1);
    const results = probing.mock.calls.filter(([file]) => file.endsWith("result.png"));
    expect(results).toHaveLength(1);
    expect(statSync(path).size).toBe(asset.sizeBytes);
    const made = (await server.services.assets.list(ana.userId, {})).filter(
      (a) => a.files.original === asset.files.original,
    );
    expect(made).toHaveLength(1);
    const previews = { type: "asset.ingest", ownerId: ana.userId, payload: { assetId: asset.id } };
    await until(async () => !(await jobs.unfinished(previews, database.db)), 30_000);
    expect(existsSync(join(config.DATA_DIR, "work", `export-${jobId}`))).toBe(false);
  } finally {
    for (const spy of [queueing, storing, probing]) spy.mockRestore();
  }
}, 60_000);

test("a file that was stored but never became an asset goes, and a finished export stays", async () => {
  const { services } = server;
  const { storage, projects, jobs } = services;
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const { path } = await exported(id, { format: "png" });

  const putFile = storage.putFile;
  const stored: string[] = [];
  const saving = vi.spyOn(storage, "putFile").mockImplementation(async (key, file, mime) => {
    await putFile(key, file, mime);
    if (!key.startsWith("exports/")) return;
    stored.push(key);
    if (key.endsWith("/original")) await projects.remove(id, ana.userId);
  });
  const { body: job } = await ana("POST", `/api/projects/${id}/exports`, { format: "png" });
  const ended = await until(async () => {
    const now = await jobs.get(job.id, ana.userId);
    return now.finishedAt && now;
  }, 30_000);
  saving.mockRestore();
  expect(ended.status).toBe("failed");
  expect(stored).toEqual([
    ended.payload.snapshot,
    `exports/${job.id}/original`,
    `exports/${job.id}/thumb`,
  ]);

  // Nothing can be deleted at first. Every export gets its try, and the next round goes on.
  const removing = vi.spyOn(storage, "remove").mockRejectedValue(new Error("It stopped here."));
  const later = new Date(Date.now() + 60_000);
  const problems = await forgetSnapshots(services, later).catch((error) => error.errors);
  removing.mockRestore();
  expect(problems.length).toBeGreaterThan(1);
  await forgetSnapshots(services, later);
  expect(await Promise.all(stored.map((key) => storage.size(key)))).toEqual([null, null, null]);
  expect(existsSync(path)).toBe(true);
}, 60_000);

test("a project saved for an export goes when the server stopped before it made the job", async () => {
  const { services } = server;
  const { storage, jobs, config } = services;
  const id = await project([cuts(film)], { width: 480, height: 270 });
  const putFile = storage.putFile;
  let lost = "";
  const saving = vi.spyOn(storage, "putFile").mockImplementation(async (key, file, mime) => {
    await putFile(key, file, mime);
    if (!/^exports\/tsk_\w+\.json$/.test(key)) return;
    lost = key;
    // The server stops here: nothing after this ever happens.
    await new Promise(() => {});
  });
  void ana("POST", `/api/projects/${id}/exports`, { format: "png" });
  await until(async () => lost);
  saving.mockRestore();

  // Another one stopped a moment later, when its job was there.
  const { body: job } = await ana("POST", `/api/projects/${id}/exports`, { format: "png" });
  const used = (await jobs.get(job.id, ana.userId)).payload.snapshot as string;
  const copyOf = (key: string) => join(config.DATA_DIR, "work", key.replace("/", "-"));
  expect(existsSync(copyOf(used))).toBe(false);
  writeFileSync(copyOf(used), "{}");

  await sweep(services);
  expect(await storage.size(lost)).not.toBeNull();
  const old = new Date(Date.now() - 2 * 24 * 3600_000);
  for (const key of [lost, used]) utimesSync(copyOf(key), old, old);
  const removing = vi.spyOn(storage, "remove").mockRejectedValue(new Error("It stopped here."));
  await expect(sweep(services)).rejects.toThrow("could not go yet");
  removing.mockRestore();
  // One that cannot go does not keep the others, and is found again.
  expect([lost, used].map((key) => existsSync(copyOf(key)))).toEqual([true, false]);
  await sweep(services);
  expect(await storage.size(lost)).toBeNull();
  expect(await storage.size(used)).not.toBeNull();
  expect([lost, used].map((key) => existsSync(copyOf(key)))).toEqual([false, false]);
}, 60_000);

test("an error of the server is told in plain words, without its paths", async () => {
  const { assets, storage } = server.services;
  const red = ["-f", "lavfi", "-i", "color=red:s=90x90", "-frames:v", "1"];
  const image = await importFile("red.png", "image/png", red);
  const clip = { type: "image", assetId: image, startMs: 0, durationMs: 1000 } as const;
  const id = await project([{ role: "main", clips: [clip] }], { width: 480, height: 270 });
  await storage.remove([(await assets.get(image, ana.userId)).files.original!]);
  const { body: job } = await ana("POST", `/api/projects/${id}/exports`, { format: "mp4" });
  const error = await until(async () => (await ana("GET", `/api/jobs/${job.id}`)).body.error);
  expect(error).toBe("Something went wrong on our side. Please try again.");
  await ana("POST", `/api/jobs/${job.id}/cancel`);
}, 60_000);
