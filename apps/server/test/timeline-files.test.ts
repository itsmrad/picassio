import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AssetRef,
  type Clip,
  clipEnd,
  emptyProject,
  type ProjectDoc,
  Track,
} from "@picassio/core";
import { expect, test } from "vitest";
import { fcpxmlFile } from "../src/projects/fcpxml.ts";
import { otioFile } from "../src/projects/otio.ts";
import { fileName } from "../src/projects/package.ts";
import { leftOut } from "../src/projects/timeline.ts";
import { randomProject } from "./random-project.ts";

const size = { width: 1920, height: 1080 };
const ASSETS: AssetRef[] = [
  {
    id: "ast_film",
    kind: "video",
    name: "Film & more.mp4",
    durationMs: 9000,
    hasAudio: true,
    ...size,
  },
  { id: "ast_quiet", kind: "video", name: "quiet.mov", durationMs: 7345, hasAudio: false, ...size },
  { id: "ast_photo", kind: "image", name: "photo.jpg", durationMs: null, hasAudio: false, ...size },
  {
    ...{ id: "ast_song", kind: "audio", name: "song.mp3", durationMs: 8000, hasAudio: true },
    ...{ width: null, height: null },
  },
];
const MEDIA = new Map(
  ASSETS.map(({ id, name, kind }) => [
    id,
    { url: `media/${encodeURIComponent(name)}`, fps: kind === "video" ? 29.97 : null },
  ]),
);
const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const frames = (ms: number, doc: ProjectDoc) => Math.round((ms * doc.canvas.fps) / 1000);

/** What a clip must look like in any timeline file, straight from the project. */
const expected = (doc: ProjectDoc, track: Track) =>
  track.clips
    .map((clip) => ({
      start: frames(clip.startMs, doc),
      end: frames(clipEnd(clip), doc),
      speed: "speed" in clip ? clip.speed : 1,
      asset: "assetId" in clip ? clip.assetId : null,
      text: clip.type === "text" ? clip.text : null,
      clip,
    }))
    .filter(({ start, end }) => end > start);

/** A clip starts at its frame of the file, or just before when it would end after the file does. */
function checkSource(doc: ProjectDoc, clip: Clip, from: number, length: number, speed: number) {
  if (!("inMs" in clip)) return expect(from).toBe(0);
  const inFile = (ms: number) => ((ms / clip.speed) * speed * doc.canvas.fps) / 1000;
  const last = Math.ceil(inFile(doc.assets[clip.assetId]!.durationMs!));
  expect(from + length * speed).toBeLessThan(last + Math.max(speed - 1, 0) + 0.001);
  expect(from).toBeLessThanOrEqual(Math.round(inFile(clip.inMs)));
  expect(from).toBeGreaterThan(inFile(clip.inMs) - speed - 1.001);
}

const assetAt = (url: string) => [...MEDIA].find(([, file]) => file.url === url)?.[0] ?? null;

// biome-ignore lint/suspicious/noExplicitAny: read as any other program would
type Json = any;
/** Reads a track with nothing but the rules of the format: things follow each other. */
function readTrack(track: Json) {
  let at = 0;
  let fade: Json = null;
  const found: Json[] = [];
  for (const item of track.children) {
    if (item.OTIO_SCHEMA === "Transition.1") {
      fade = item;
      continue;
    }
    const length = item.source_range.duration.value;
    expect(length).toBeGreaterThan(0);
    if (item.OTIO_SCHEMA === "Clip.2") {
      const media = item.media_references[item.active_media_reference_key];
      const effect = (kind: string) => item.effects.find((e: Json) => e.effect_name === kind);
      found.push({
        ...{ start: at, end: at + length, from: item.source_range.start_time.value },
        speed: effect("LinearTimeWarp")?.time_scalar ?? 1,
        gainDb: effect("Volume")?.metadata.picassio.gainDb,
        asset: media.target_url ? assetAt(media.target_url) : null,
        text: media.parameters?.text ?? null,
        ...{ enabled: item.enabled, fade },
      });
    }
    fade = null;
    at += length;
  }
  return found;
}

test("random projects read back from the OTIO file with every cut, trim, speed, and volume", () => {
  let fades = 0;
  for (const seed of SEEDS) {
    const doc = randomProject(seed, ASSETS);
    const { tracks } = JSON.parse(otioFile("Trip", doc, MEDIA));
    const visual = doc.tracks.filter((t) => t.kind === "visual" && t.role !== "captions");
    const heard = (t: Track) =>
      expected(doc, t).filter((c) => t.kind === "audio" || c.asset === "ast_film");
    const sounding = visual.filter((t) =>
      t.clips.some((c) => "assetId" in c && c.assetId === "ast_film"),
    );
    const sounds = [...sounding, ...doc.tracks.filter((t) => t.kind === "audio")];
    expect(tracks.children.map((t: Json) => t.kind)).toEqual([
      ...visual.map(() => "Video"),
      ...sounds.map(() => "Audio"),
    ]);
    visual.forEach((track, i) => {
      const written = tracks.children[i];
      expect(written.enabled).toBe(!track.hidden);
      const read = readTrack(written);
      const wanted = expected(doc, track);
      expect(read.map(({ fade, enabled, gainDb, from, ...rest }) => rest)).toEqual(
        wanted.map(({ clip, ...rest }) => rest),
      );
      wanted.forEach(({ clip, start, end, speed }, n) => {
        checkSource(doc, clip, read[n]!.from, end - start, speed);
        const transition = "transitionIn" in clip ? clip.transitionIn : null;
        const { fade } = read[n]!;
        expect(fade?.name).toBe(transition?.type);
        if (!transition) return;
        fades++;
        expect(fade.out_offset.value).toBe(
          Math.min(end - start, frames(transition.durationMs, doc)),
        );
      });
    });
    sounds.forEach((track, i) => {
      const written = tracks.children[visual.length + i];
      expect(written.enabled).toBe(!track.muted);
      const read = readTrack(written);
      heard(track).forEach(({ clip, start, end, speed }, n) => {
        checkSource(doc, clip, read[n]!.from, end - start, speed);
      });
      expect(read.map(({ text, fade, from, ...rest }) => rest)).toEqual(
        heard(track).map(({ clip, text, ...rest }) => ({
          ...rest,
          enabled: !("muted" in clip && clip.muted),
          gainDb: ("gainDb" in clip ? clip.gainDb : 0) + track.gainDb + doc.audio.masterGainDb,
        })),
      );
    });
    expect(
      tracks.markers.map((m: Json) => [m.name, m.comment, m.marked_range.start_time.value]),
    ).toEqual(doc.markers.map((m) => [m.name, m.notes, frames(m.atMs, doc)]));
  }
  expect(fades).toBeGreaterThan(100);
});

test("random projects read back from the FCPXML file", () => {
  for (const seed of SEEDS) {
    const doc = randomProject(seed, ASSETS);
    const xml = fcpxmlFile("Trip", doc, MEDIA);
    const { fps } = doc.canvas;
    const number = (time: string) => {
      const [, over, under] = time.match(/^(\d+)(?:\/(\d+))?s$/)!;
      return (Number(over) / Number(under ?? 1)) * fps;
    };
    const lanes = [...xml.matchAll(/<spine lane="(-?\d+)"[^>]*>(.*?)<\/spine>/gs)];
    const tracks = doc.tracks.filter((t) => t.role !== "captions" && expected(doc, t).length);
    const inOrder = [
      ...tracks.filter((t) => t.kind === "visual"),
      ...tracks.filter((t) => t.kind === "audio"),
    ];
    expect(lanes.length).toBe(inOrder.length);
    lanes.forEach(([, lane, content], i) => {
      const track = inOrder[i]!;
      expect(Number(lane) < 0).toBe(track.kind === "audio");
      let at = 0;
      const found = [];
      const starts: number[] = [];
      for (const [, kind, words] of content!.matchAll(
        /<(gap|title|video|asset-clip|transition) ([^>]*)>/g,
      )) {
        const word = Object.fromEntries(
          [...words!.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]),
        );
        const [start, length] = [number(word.offset!), number(word.duration!)];
        if (kind === "transition") {
          expect(start + length / 2).toBeCloseTo(at, 6);
          continue;
        }
        expect(start).toBeCloseTo(at, 6);
        at = start + length;
        if (kind === "gap") continue;
        const from = kind === "asset-clip" ? Math.round(number(word.start!)) : 0;
        found.push([kind, Math.round(start), Math.round(at)]);
        starts.push(from);
      }
      const names = { video: "asset-clip", audio: "asset-clip", image: "video", text: "title" };
      expect(found).toEqual(
        expected(doc, track).flatMap(({ clip, start, end }) => {
          if (clip.type === "graphic" || clip.type === "caption") return [];
          // The start is written in the time that the speed gives.
          checkSource(doc, clip, starts.shift()!, end - start, 1);
          return [[names[clip.type], start, end]];
        }),
      );
    });
  }
});

test("says what is left out, and nothing about a plain project", () => {
  expect(leftOut(emptyProject(), new Map())).toEqual([]);
  const doc = emptyProject();
  doc.assets = { ast_film: ASSETS[0]! };
  const at = { durationMs: 1000 };
  doc.tracks[1] = Track.parse({
    ...doc.tracks[1]!,
    clips: [
      { type: "graphic", id: "a", startMs: 0, ...at, graphic: {} },
      {
        ...{ type: "text", id: "b", startMs: 1000, ...at, text: "Hi" },
        ...{ transitionIn: { type: "wipe", durationMs: 300 }, color: { blur: 3 } },
      },
      {
        type: "video",
        id: "c",
        startMs: 2000,
        ...at,
        assetId: "ast_film",
        transform: { x: 0 },
        removeColor: {},
      },
      { type: "video", id: "d", startMs: 3000, durationMs: 1, assetId: "ast_film" },
    ],
  });
  const text = leftOut(doc, new Map()).join("\n");
  for (const part of [
    '"Film & more.mp4" could not be found',
    "1 graphic:",
    "1 text:",
    "1 clip: position",
    "1 clip: colour",
    "1 clip: a colour made see-through",
    "only their names",
    "1 clip: shorter than a frame",
    "Volumes",
  ]) {
    expect(text).toContain(part);
  }
});

test("file names stay in the folder, keep a fitting ending, and never clash", () => {
  const taken = new Set<string>();
  const named = (name: string, mime = "video/mp4") => fileName({ name, mime }, taken);
  expect([
    named("a.mp4"),
    named("A.MP4"),
    named("../../etc/passwd"),
    named("..\\x:y\n.mp4"),
    named("Take 2.5", "audio/webm"),
    named("...", "image/png"),
    named("CON.mp4"),
    named("lpt1.old.mov", "video/quicktime"),
    named("Console.mp4"),
    named("👋🏽".repeat(200)).length < 220,
  ]).toEqual([
    "media/a.mp4",
    "media/A (2).MP4",
    "media/_.._etc_passwd.mp4",
    "media/_x_y_.mp4",
    "media/Take 2.5.webm",
    "media/file.png",
    "media/_CON.mp4",
    "media/_lpt1.old.mov",
    "media/Console.mp4",
    true,
  ]);
});

/**
 * By hand, with the official library and its FCPXML reader:
 *   uv venv -p 3.12 otio
 *   uv pip install --python otio/bin/python opentimelineio==0.18.1 otio-fcpx-xml-adapter==1.0.0
 *   OTIO_PYTHON=$PWD/otio/bin/python npx vitest run apps/server/test/timeline-files.test.ts
 */
test.skipIf(!process.env.OTIO_PYTHON)("the official library reads both files", () => {
  const dir = mkdtempSync(join(tmpdir(), "picassio-otio-"));
  mkdirSync(join(dir, "files"));
  const filmed = new Map([...MEDIA].filter(([id]) => id !== "ast_photo"));
  for (const seed of SEEDS) {
    const doc = randomProject(seed, ASSETS);
    const otio = otioFile("Trip", doc, MEDIA);
    const wanted = JSON.parse(otio)
      .tracks.children.filter((track: Json) => track.kind === "Video")
      .map((track: Json) => readTrack(track).map(({ start, end, from }) => [start, end, from]));
    const file = join(dir, "files", String(seed));
    writeFileSync(`${file}.otio`, otio);
    writeFileSync(`${file}.fcpxml`, fcpxmlFile("Trip", doc, MEDIA));
    // The reader fails on pictures that stand directly on a track, which the format allows.
    const films = randomProject(
      seed,
      ASSETS.filter((a) => a.kind !== "image"),
    );
    writeFileSync(`${file}.films`, fcpxmlFile("Trip", films, filmed));
    const clips = films.tracks.flatMap((track) => expected(films, track));
    writeFileSync(`${file}.count`, String(clips.filter(({ asset }) => asset).length));
    writeFileSync(`${file}.json`, JSON.stringify(wanted));
  }
  const script = join(dir, "check.py");
  writeFileSync(script, CHECK);
  const python = process.env.OTIO_PYTHON!;
  const out = execFileSync(python, ["-I", script, join(dir, "files")], { encoding: "utf8" });
  expect(out.trim()).toBe(`${SEEDS.length} read`);
});

const CHECK = `
import glob, json, sys
from xml.etree import ElementTree
import opentimelineio as otio
S = otio.schema
files = glob.glob(sys.argv[1] + "/*.otio")
for path in files:
    timeline = otio.adapters.read_from_file(path)
    for thing in timeline.find_children():
        assert not thing.is_unknown_schema, thing
    wanted = json.load(open(path[:-4] + "json"))
    found = []
    for track in timeline.video_tracks():
        clips = []
        for clip in track.find_clips():
            place = clip.range_in_parent()
            start = place.start_time.value
            clips.append([start, start + place.duration.value, clip.source_range.start_time.value])
            clip.trimmed_range_in_parent()
        found.append(clips)
    assert found == wanted, (path, found, wanted)
    again = otio.adapters.write_to_string(timeline, "otio_json")
    assert otio.adapters.read_from_string(again, "otio_json").is_equivalent_to(timeline)
    ElementTree.parse(path[:-4] + "fcpxml")
    films = otio.adapters.read_from_file(path[:-4] + "films", "fcpx_xml")
    films = films if isinstance(films, S.Timeline) else films[0]
    count = len(list(films.find_clips()))
    assert count == int(open(path[:-4] + "count").read()), (path, count)
print(len(files), "read")
`;
