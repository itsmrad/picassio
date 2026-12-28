import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { promisify } from "node:util";
import { crc32, deflateSync } from "node:zlib";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { assets as assetTable, jobs as jobTable } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { fileName } from "../src/projects/package.ts";
import { testServer, until } from "./helpers.ts";

/*
 * Files made to stop the server, slow it down, or read what is not theirs. Each is made here, sent
 * the way a browser sends it, and must end as a clear refusal or a safe import, with nothing left
 * behind.
 */

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let dir: string;
/** Counts who asks for it. No upload may. */
let visits = 0;
const web = createServer((_, response) => {
  visits++;
  response.end();
});
let address: string;
const lag = monitorEventLoopDelay({ resolution: 20 });

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  dir = await mkdtemp(join(server.services.config.DATA_DIR, "made-"));
  registerMediaJobs(server.services);
  await server.services.jobs.start(3);
  await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  lag.enable();
});
afterAll(async () => {
  await server.close();
  web.close();
});

const REFUSED = /not a video, picture, or sound file|damaged or incomplete/;
const TOO_LARGE = /over 120 megapixels|larger than 8K/;

/** Uploads these bytes, waits for the import to end, and checks that it left nothing behind. */
async function upload(bytes: Uint8Array, mime = "video/mp4", name = "file.mp4") {
  const { config, database, storage, assets } = server.services;
  lag.reset();
  const started = await ana("POST", "/api/assets", { name, mime, sizeBytes: bytes.length });
  expect(started.status, JSON.stringify(started.body)).toBe(201);
  const { id } = started.body.asset;
  const part = started.body.partBytes;
  for (let at = 0; at < bytes.length; at += part) {
    const piece = Uint8Array.from(bytes.subarray(at, at + part));
    expect((await ana("PUT", `/api/assets/${id}/upload?offset=${at}`, piece)).status).toBe(200);
  }
  expect((await ana("POST", `/api/assets/${id}/upload/finish`)).status).toBe(200);
  const job = await until(async () => {
    const [row] = await database.db
      .select()
      .from(jobTable)
      .where(sql`${jobTable.payload}->>'assetId' = ${id}`);
    return row?.finishedAt && row;
  }, 50_000);
  // One try is enough to know that a file is bad.
  expect(job.attempts, job.error ?? "").toBe(1);

  const asset = await until(async () => {
    const now = await assets.get(id, ana.userId);
    return now.status !== "processing" && now;
  });
  expect(existsSync(assets.uploadPath(id))).toBe(false);
  const work = join(config.DATA_DIR, "work");
  expect(existsSync(work) ? readdirSync(work) : []).toEqual([]);
  const folder = join(config.DATA_DIR, "files", "assets", id);
  const stored = () => (existsSync(folder) ? readdirSync(folder).length : 0);
  if (asset.status === "failed") expect(asset.files).toEqual({});
  await expect.poll(stored).toBe(Object.keys(asset.files).length);
  if (asset.status === "ready")
    expect(await storage.size(asset.files.original!)).toBe(bytes.length);
  expect(await programsReading(id)).toEqual([]);
  expect((await server.anonymous("GET", "/api/health")).status).toBe(200);
  // In nanoseconds. Nobody else had to wait for this file.
  expect(lag.max / 1e9).toBeLessThan(2);
  return asset;
}

/** Programs that still work on this file. */
async function programsReading(id: string) {
  if (!existsSync("/proc/self/cmdline")) return [];
  const all = await Promise.all(
    readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .map((pid) => readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")),
  );
  return all.filter((line) => line.includes(id));
}

async function refused(bytes: Uint8Array, why = REFUSED, mime?: string) {
  const { status, error } = await upload(bytes, mime);
  expect({ status, error }).toEqual({ status: "failed", error: expect.stringMatching(why) });
}

const PICTURE = ["-f", "lavfi", "-i", "testsrc2=s=64x36:r=30:d=3"];
const TONE = ["-f", "lavfi", "-i", "sine=d=3:r=48000"];

async function make(name: string, ...args: string[]) {
  const path = join(dir, name);
  await server.services.ffmpeg.run([...args, path]);
  return readFileSync(path);
}
const video = (name: string) =>
  make(name, ...PICTURE, ...TONE, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-g", "15");

const u16 = (...values: number[]) => Buffer.from(values.flatMap((v) => [(v >> 8) & 255, v & 255]));
const u32 = (...values: number[]) => {
  const bytes = Buffer.alloc(values.length * 4);
  for (const [i, value] of values.entries()) bytes.writeUInt32BE(value, i * 4);
  return bytes;
};
/** Copies the bytes with others in one place. */
function patch(bytes: Buffer, at: number, change: Buffer) {
  expect(at).toBeGreaterThan(0);
  const copy = Buffer.from(bytes);
  change.copy(copy, at);
  return copy;
}

const chunk = (type: string, data: Buffer) => {
  const named = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), named, u32(crc32(named))]);
};
/** A grey picture of 16 by 16, which can claim another size and hold other chunks. */
const png = ({ width = 16, height = 16, chunks = [] as Buffer[] } = {}) =>
  Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.concat([u32(width, height), Buffer.from([8, 0, 0, 0, 0])])),
    ...chunks,
    chunk("IDAT", deflateSync(Buffer.alloc(16 * 17))),
    chunk("IEND", Buffer.alloc(0)),
  ]);

const box = (type: string, ...parts: Buffer[]) => {
  const inside = Buffer.concat(parts);
  return Buffer.concat([u32(inside.length + 8), Buffer.from(type), inside]);
};
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/** Where a track says that its pictures are: in the same file, or in another one. */
const HERE = box("url ", u32(1));
const elsewhere = (path: string) => {
  const name = Buffer.from(path.length % 2 ? path : `${path}\0`);
  const skipped = Buffer.alloc(4 + 10 + 28 + 12 + 64 + 16);
  return box("alis", skipped, u16(0, 0), Buffer.alloc(16), u16(2, name.length), name, u16(0xffff));
};

/** A QuickTime file of one JPEG, shown for a second. Every number in it can be a lie. */
function movie(
  jpeg: Buffer,
  {
    tracks = 1,
    samples = 1,
    size = jpeg.length,
    width = 64,
    height = 36,
    lasts = 1000,
    source = HERE,
  } = {},
) {
  const start = box("ftyp", Buffer.from("qt  "), u32(0), Buffer.from("qt  "));
  const entry = box(
    "jpeg",
    ...[u32(0), u16(0, 1), Buffer.alloc(16), u16(width, height), u32(0x480000, 0x480000, 0)],
    ...[u16(1), Buffer.alloc(32), u16(24, 0xffff)],
  );
  const track = (id: number) =>
    box(
      "trak",
      box(
        "tkhd",
        u32(3, 0, 0, id, 0, 1000, 0, 0, 0, 0),
        MATRIX,
        u32(width * 65536, height * 65536),
      ),
      box(
        "mdia",
        box("mdhd", u32(0, 0, 0, 1000, 1000, 0)),
        box("hdlr", u32(0), Buffer.from("mhlrvide"), Buffer.alloc(13)),
        box(
          "minf",
          box("vmhd", u32(1, 0, 0)),
          box("dinf", box("dref", u32(0, 1), source)),
          box(
            "stbl",
            box("stsd", u32(0, 1), entry),
            box("stts", u32(0, 1, samples, lasts)),
            box("stsc", u32(0, 1, 1, samples, 1)),
            box("stsz", u32(0, size, samples)),
            box("stco", u32(0, 1, start.length + 8)),
          ),
        ),
      ),
    );
  const ids = Array.from({ length: tracks }, (_, i) => i + 1);
  const about = u32(0, 0, 0, 1000, 1000, 0x10000, 0x1000000, 0, 0);
  const whole = box("mvhd", about, MATRIX, u32(0, 0, 0, 0, 0, 0, tracks + 1));
  return Buffer.concat([start, box("mdat", jpeg), box("moov", whole, ...ids.map(track))]);
}

/** A sound file of a second, with these claims about itself. */
function wav({ channels = 1, rate = 8000, bits = 16, says = 16_000, bytes = 16_000 } = {}) {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(0xffffffff, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE((rate * channels * (bits / 8)) % 2 ** 32, 28);
  head.writeUInt16LE((channels * (bits / 8)) % 2 ** 16, 32);
  head.writeUInt16LE(bits, 34);
  head.write("data", 36);
  head.writeUInt32LE(says, 40);
  return Buffer.concat([head, Buffer.alloc(bytes, 7)]);
}

test("cut-off files play up to where they end, or are refused", async () => {
  const whole = await video("whole.mp4");
  // The list of pictures is at the end of the file, and missing.
  await refused(whole.subarray(0, whole.length >> 1));
  await refused(whole.subarray(0, 20));
  const streamed = await make("whole.mkv", ...PICTURE, ...TONE, "-pix_fmt", "yuv420p");
  for (const part of [0.6, 0.1]) {
    const { status, error } = await upload(streamed.subarray(0, streamed.length * part));
    if (status === "ready") expect(error).toMatch(/ends early/);
    else expect(error).toMatch(REFUSED);
  }
  await refused(png().subarray(0, 30), REFUSED, "image/png");
}, 60_000);

test("the content decides what a file is, not its name or its type", async () => {
  const picture = await upload(png(), "video/mp4", "holiday.mp4");
  expect(picture).toMatchObject({ status: "ready", kind: "image", mime: "image/png" });
  const film = await upload(await video("film.mp4"), "image/png", "holiday.png");
  expect(film).toMatchObject({ status: "ready", kind: "video", mime: "video/mp4" });
  await refused(Buffer.from("MZ\x90\0 This program cannot be run in DOS mode.".repeat(50)));
  await refused(Buffer.from("<!doctype html><script>alert(1)</script>".repeat(50)));

  for (const mime of ["image/svg+xml", "font/ttf", "text/vtt", "constructor", "__proto__", ""]) {
    const { status, body } = await ana("POST", "/api/assets", { name: "a", mime, sizeBytes: 9 });
    expect([mime, status, body.error?.code ?? body.code]).toEqual([mime, 422, "unsupported_type"]);
  }
}, 60_000);

describe("text that names other files", () => {
  const lists: Record<string, (target: string) => string> = {
    concat: (target) => `ffconcat version 1.0\nfile '${target}'\nduration 1\n`,
    hls: (target) => `#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:3,\n${target}\n#EXT-X-ENDLIST\n`,
    "hls key": (target) =>
      `#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-KEY:METHOD=AES-128,URI="${target}"\n#EXTINF:3,\na.ts\n#EXT-X-ENDLIST\n`,
    dash: (target) =>
      `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT3S"><Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1"><BaseURL>${target}</BaseURL></Representation></AdaptationSet></Period></MPD>`,
    sdp: () => "v=0\no=- 0 0 IN IP4 127.0.0.1\ns=x\nc=IN IP4 127.0.0.1\nm=video 5004 RTP/AVP 96\n",
    svg: (target) =>
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="9" height="9" onload="fetch('${address}')"><script href="${target}">fetch("${address}")</script><image width="9" height="9" xlink:href="${target}"/></svg>`,
  };

  test("opens neither files on this server nor addresses", async () => {
    // A real video, so that whoever opens it gets a video out of it.
    await video("secret.mp4");
    const secret = join(dir, "secret.mp4");
    // Without our limits, FFmpeg does follow such a list.
    const list = join(dir, "list.txt");
    writeFileSync(list, lists.concat!(`${address}/x`));
    const open = ["-v", "error", "-safe", "0", "-protocol_whitelist", "file,http,tcp"];
    const { FFPROBE_PATH } = server.services.config;
    await promisify(execFile)(FFPROBE_PATH, [...open, "-f", "concat", list]).catch(() => {});
    expect(visits).toBeGreaterThan(0);

    visits = 0;
    for (const write of Object.values(lists)) {
      for (const target of [secret, `file://${secret}`, `${address}/x.mp4`]) {
        await refused(Buffer.from(write(target)));
      }
    }
    expect(visits).toBe(0);
  }, 60_000);

  test("a QuickTime file cannot take its pictures from another file", async () => {
    const jpeg = await make("one.jpg", ...PICTURE, "-frames:v", "1");
    expect(await upload(movie(jpeg))).toMatchObject({ status: "ready", kind: "video", width: 64 });
    for (const target of [join(dir, "one.jpg"), `${address}/x.jpg`]) {
      const outside = movie(jpeg, { source: elsewhere(target) });
      // Its own copy of the picture is gone.
      const { status, error } = await upload(outside.fill(0, 28, 28 + jpeg.length));
      expect([status, error]).toEqual(["failed", expect.stringMatching(REFUSED)]);
    }
    expect(visits).toBe(0);
  }, 60_000);
});

test("a small picture that states a huge size", async () => {
  await refused(png({ width: 30_000, height: 30_000 }), TOO_LARGE, "image/png");
  await refused(png({ width: 2 ** 31 - 1, height: 2 ** 31 - 1 }), /./, "image/png");
  await refused(png({ width: 0, height: 0 }), /./, "image/png");
  const huge = u16(65_000, 65_000);
  const jpeg = await make("big.jpg", ...PICTURE, "-frames:v", "1");
  const size = jpeg.indexOf(Buffer.from("ffc0", "hex"));
  await refused(patch(jpeg, size + 5, huge), /./, "image/jpeg");
  const gif = await make("big.gif", ...PICTURE, "-frames:v", "1");
  await refused(patch(gif, 6, huge), /./, "image/gif");
  // Only the film claims it. The picture inside says what it is.
  const film = await upload(movie(jpeg, { width: 65_000, height: 65_000 }));
  expect(film).toMatchObject({ status: "ready", width: 64, height: 36 });
}, 60_000);

test("a picture with absurd pixels keeps a size that can be saved", async () => {
  for (const shape of [u32(1, 2 ** 31 - 1), u32(2 ** 31 - 1, 1)]) {
    const odd = png({ chunks: [chunk("pHYs", Buffer.concat([shape, Buffer.from([0])]))] });
    expect(await upload(odd, "image/png")).toMatchObject({
      status: "ready",
      width: 16,
      height: 16,
    });
  }
}, 60_000);

test("text that takes far more room in memory than in the file", async () => {
  // Each unpacks to 200 MB. FFmpeg leaves out what is over its limit.
  const packed = deflateSync(Buffer.alloc(200_000_000, 1));
  const text = (i: number) =>
    chunk("zTXt", Buffer.concat([Buffer.from(`Comment${i}\0\0`), packed]));
  const bomb = png({ chunks: Array.from({ length: 4 }, (_, i) => text(i)) });
  const before = process.memoryUsage().rss;
  expect(await upload(bomb, "image/png")).toMatchObject({ status: "ready", width: 16 });

  // A title of a character that takes six when ffprobe writes it as JSON: 48 MB.
  const title = Buffer.concat([Buffer.from("\0a\0"), Buffer.alloc(8_000_000, 1)]);
  const frame = Buffer.concat([Buffer.from("TXXX"), u32(title.length), u16(0), title]);
  const sevenBits = [21, 14, 7, 0].map((shift) => (frame.length >> shift) & 127);
  const tag = Buffer.concat([Buffer.from("ID3\x03\0\0"), Buffer.from(sevenBits), frame]);
  await refused(Buffer.concat([tag, await make("tone.aac", ...TONE)]), REFUSED, "audio/aac");
  expect(process.memoryUsage().rss - before).toBeLessThan(300_000_000);
}, 60_000);

test("lengths that are wrong, endless, or no number", async () => {
  // Four pictures: the last comes after more than a day, and the file says that it is over sooner.
  const late = "setpts=if(lt(N\\,3)\\,N\\,100000)/TB";
  const long = await make("late.mkv", ...PICTURE, "-vf", late, "-frames:v", "4");
  const field = (bytes: Buffer) => bytes.indexOf(Buffer.from("448988", "hex")) + 3;
  const states = (bytes: Buffer, ms: number) => {
    const change = Buffer.alloc(8);
    change.writeDoubleBE(ms);
    return patch(bytes, field(bytes), change);
  };
  const started = Date.now();
  await refused(states(long, 3000), /longer than 6 hours/);
  // One picture that is shown for more than a day.
  const jpeg = await make("still.jpg", ...PICTURE, "-frames:v", "1");
  await refused(movie(jpeg, { lasts: 100_000_000 }), /longer than 6 hours/);
  expect(Date.now() - started).toBeLessThan(20_000);

  const short = await make("short.mkv", ...PICTURE, "-pix_fmt", "yuv420p");
  for (const ms of [1e15, Number.POSITIVE_INFINITY, Number.NaN, -5, 0]) {
    const { status, durationMs, error } = await upload(states(short, ms));
    if (status === "failed") expect(error).toMatch(/longer than 6 hours|damaged/);
    else expect(Math.abs(durationMs! - 3000), `${ms}: ${durationMs}`).toBeLessThan(100);
  }
}, 60_000);

test("a sound file that lies about itself", async () => {
  // As programs write it that do not know the length yet.
  const endless = await upload(wav({ says: 0xffffffff }), "audio/wav");
  expect(endless).toMatchObject({ status: "ready", kind: "audio" });
  expect(Math.abs(endless.durationMs! - 1000)).toBeLessThan(20);
  const lies = [
    { channels: 65_535 },
    { channels: 0 },
    { rate: 0 },
    { rate: 2 ** 32 - 1 },
    { rate: 2 ** 31 - 1 },
    { bits: 0 },
    { bits: 65_535 },
  ];
  for (const lie of lies) {
    const { status, error } = await upload(wav(lie), "audio/wav");
    expect([JSON.stringify(lie), status, error]).toEqual([
      JSON.stringify(lie),
      expect.stringMatching(/ready|failed/),
      status === "failed" ? expect.stringMatching(REFUSED) : expect.anything(),
    ]);
  }
}, 60_000);

test("thousands of tracks, and one that claims millions of pictures", async () => {
  const jpeg = await make("tiny.jpg", ...PICTURE, "-frames:v", "1");
  await refused(movie(jpeg, { tracks: 3000 }), /more than 200 tracks/);
  // Its list of pictures would take gigabytes.
  const started = Date.now();
  await refused(movie(jpeg, { samples: 170_000_000, size: 1 }), /./);
  expect(Date.now() - started).toBeLessThan(20_000);
}, 60_000);

test("broken fonts and subtitles, by themselves and inside a video", async () => {
  const font = Buffer.concat([u32(0x10000), u16(0xffff, 0xffff, 0xffff, 0xffff)]);
  const table = Buffer.concat([Buffer.from("glyf"), u32(0, 0xfffffff0, 0xffffffff)]);
  const ttf = Buffer.concat([font, ...Array.from({ length: 50 }, () => table)]);
  // Like a zip: a few bytes of packed tables that say they unpack to 4 GB.
  const packed = deflateSync(Buffer.alloc(5_000_000));
  const facts = [u32(0x10000, 44 + 20 + packed.length), u16(1, 0), u32(0xffffffff)];
  const entry = [Buffer.from("glyf"), u32(64, packed.length, 0xffffffff, 0)];
  const woff = Buffer.concat([Buffer.from("wOFF"), ...facts, Buffer.alloc(24), ...entry, packed]);
  const zip = Buffer.concat([Buffer.from("PK\x03\x04\x14\0\0\0\x08\0"), Buffer.alloc(20), packed]);
  for (const bytes of [ttf, woff, zip]) await refused(bytes);

  const srt = "1\n99:99:99,999 --> 00:00:00,000\n<font face='../../etc/passwd'>x\n\n".repeat(500);
  const ass = `[Script Info]\nPlayResX: 999999999\n[Events]\nDialogue: 0,0:00:00.00,9:99:99.99,,,0,0,0,,{\\fs999999999\\t(\\p1}m 0 0 l 9 9\n[Fonts]\nfontname: ../../x\n!!!!\n`;
  const vtt = `WEBVTT\n\nSTYLE\n::cue { background: url(${address}) }\n\n00:00.000 --> 99:00.000\n\xff\xfe\n`;
  for (const text of [srt, ass, vtt]) await refused(Buffer.from(text, "latin1"));

  writeFileSync(join(dir, "bad.ttf"), ttf);
  writeFileSync(join(dir, "bad.ass"), ass.replace("9:99:99.99", "0:00:02.00"));
  const both = ["-i", join(dir, "bad.ass"), "-attach", join(dir, "bad.ttf")];
  const inside = await make(
    "inside.mkv",
    ...[...PICTURE, "-f", "ass", ...both, "-metadata:s:t", "mimetype=application/x-truetype-font"],
    ...["-pix_fmt", "yuv420p", "-c:s", "copy"],
  );
  const asset = await upload(inside, "video/x-matroska");
  expect(asset).toMatchObject({ status: "ready", kind: "video", error: null });
  expect(visits).toBe(0);
}, 60_000);

test("odd names stay names", async () => {
  const names = {
    "../../../../etc/passwd": "../../../../etc/passwd",
    "/etc/passwd\r\nset-cookie: a=b": "/etc/passwdset-cookie: a=b",
    "holiday\u202egpj.exe": "holidaygpj.exe",
    "\u2066\u202e": "File",
    // Arabic needs this mark, and it turns nothing around.
    "صورة\u200f.png": "صورة\u200f.png",
    ["ب".repeat(300)]: "ب".repeat(300),
    "CON.png": "CON.png",
    "$(reboot) `id` ; | %d %s.png": "$(reboot) `id` ; | %d %s.png",
  };
  for (const [name, kept] of Object.entries(names)) {
    const asset = await upload(png(), "image/png", name);
    expect(asset).toMatchObject({ status: "ready", name: kept });
    expect(asset.files.original).toBe(`assets/${asset.id}/original`);
    const { status, headers } = await ana(
      "GET",
      `/api/assets/${asset.id}/files/original?download=1`,
    );
    expect([status, headers.get("content-type")]).toEqual([200, "image/png"]);
    expect(headers.get("content-disposition")).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent(kept)}`,
    );
    expect(headers.get("set-cookie")).toBeNull();
    // As it is called in the zip of a project.
    expect(fileName(asset, new Set())).toMatch(/^media\/(?!\.)[^/\\]+\.png$/);
    const renamed = await ana("PATCH", `/api/assets/${asset.id}`, { name });
    expect(renamed.body.name).toBe(kept.trim());
  }
  const start = (name: string) =>
    ana("POST", "/api/assets", { name, mime: "image/png", sizeBytes: 9 });
  for (const name of ["a\0.png", "", "x".repeat(301)]) {
    expect([name, (await start(name)).status]).toEqual([name, 400]);
  }
  // Half an emoji, which cannot be stored or put into an address.
  expect((await start("half \ud83d.png")).status).toBe(201);
}, 60_000);

test("a refused import says so even when storage cannot delete", async () => {
  const { storage, database } = server.services;
  const remove = vi.spyOn(storage, "remove").mockRejectedValue(new Error("Storage is away."));
  try {
    const bytes = Buffer.from("not a video ".repeat(50));
    const about = { name: "a.mp4", mime: "video/mp4", sizeBytes: bytes.length };
    const { id } = (await ana("POST", "/api/assets", about)).body.asset;
    await ana("PUT", `/api/assets/${id}/upload?offset=0`, Uint8Array.from(bytes));
    await ana("POST", `/api/assets/${id}/upload/finish`);
    await until(async () => remove.mock.calls.length > 0);
    const [row] = await database.db.select().from(assetTable).where(sql`${assetTable.id} = ${id}`);
    expect(row).toMatchObject({ status: "failed", error: expect.stringMatching(REFUSED) });
  } finally {
    remove.mockRestore();
  }
}, 60_000);
