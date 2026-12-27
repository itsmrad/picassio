/**
 * Edits the same footage once in the style of each reference, then measures every result against
 * every reference. A result should be closest to its own reference.
 *   node scripts/bench-style-videos.ts <folder> [reference ...]   edits and measures
 *   node scripts/bench-style-videos.ts <folder> table             prints all results
 * The folder holds `references/*.mp4`, and `footage/` with talk.mp4, talk.srt, other.mp4, song.mp4.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emptyProject } from "@picassio/core";
import type { TranscriptWord } from "../src/db/schema.ts";
import { analyse } from "../src/style/analyse.ts";
import { distance } from "../src/style/distance.ts";
import type { StyleValues } from "../src/style/fields.ts";
import { type Footage, ffmpeg, prove, put, valuesOf } from "../test/style/proof.ts";

const [dir = "bench-style", ...asked] = process.argv.slice(2);
const names = readdirSync(join(dir, "references"))
  .filter((f) => f.endsWith(".mp4"))
  .map((f) => f.replace(/\.mp4$/, ""));
const out = join(dir, "results");
mkdirSync(out, { recursive: true });

interface Result {
  name: string;
  style: StyleValues;
  before: StyleValues;
  after: StyleValues;
  notes: string[];
}

if (asked[0] === "table") table();
else for (const name of asked.length ? asked : names) await bench(name);

async function bench(name: string) {
  const analysis = await analyse(join(dir, "references", `${name}.mp4`), { ffmpeg });
  const style = valuesOf(analysis);
  const tall = analysis.height > analysis.width;
  const canvas = { ...(tall ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }) };
  const proof = await prove(out, name, style, await realFootage(canvas));
  const { notes, beforeValues: before, afterValues: after } = proof;
  const result: Result = { name, style, before, after, notes };
  writeFileSync(join(out, `${name}.json`), JSON.stringify(result, null, 1));
  console.log(`${name}: ${proof.before.total} -> ${proof.after.total}`);
  const was = new Map(proof.before.fields.map((f) => [f.key, f.distance]));
  for (const { key, distance } of proof.after.fields) {
    const values = `${JSON.stringify(style[key])} / ${JSON.stringify(after[key])}`;
    console.log(`  ${key.padEnd(24)} ${was.get(key) ?? "-"} -> ${distance}   ${values}`);
  }
  for (const note of notes) console.log(`  note: ${note}`);
}

function table() {
  const results = names.map(
    (name): Result => JSON.parse(readFileSync(join(out, `${name}.json`), "utf8")),
  );
  const row = (cells: Array<string | number>) => console.log(`| ${cells.join(" | ")} |`);
  row(["Edited like", "No style", ...names, "Closest to"]);
  row(Array(names.length + 3).fill("---"));
  for (const { name, style, before, after } of results) {
    const each = results.map((r) => ({ to: r.name, far: distance(r.style, after).total }));
    const closest = each.reduce((a, b) => (b.far < a.far ? b : a)).to;
    const none = distance(style, before).total;
    row([name, ...[none, ...each.map((e) => e.far)].map((n) => n.toFixed(2)), closest]);
  }
}

/** A minute of somebody talking, then three other shots, over a song. Nothing else done. */
async function realFootage(size: { width: number; height: number }): Promise<Footage> {
  const at = (file: string) => join(dir, "footage", file);
  const files = new Map([
    ["talk", at("talk.mp4")],
    ["other", at("other.mp4")],
    ["song", at("song.mp4")],
  ]);
  const doc = emptyProject({ ...size, fps: 30 });
  for (const [id, path] of files) {
    const { video, audio, durationMs } = await ffmpeg.probe(path);
    const { width, height } = video!;
    const kind = id === "song" ? ("audio" as const) : ("video" as const);
    const about = { kind, name: id, durationMs: durationMs!, hasAudio: !!audio, width, height };
    doc.assets[id] = { id, ...about };
  }
  const talkMs = 40_000;
  const clip = (
    id: string,
    assetId: string,
    startMs: number,
    durationMs: number,
    inMs: number,
  ) => ({
    ...{ type: "video", id, assetId, startMs, durationMs, inMs },
    transform: { fit: "cover" },
  });
  put(doc, "main", [
    clip("a", "talk", 0, talkMs, 0),
    ...[0, 1, 2].map((n) => clip(`b${n}`, "other", talkMs + n * 5000, 5000, 2000 + n * 12_000)),
  ]);
  const song = { type: "audio", id: "m", assetId: "song", startMs: 0, inMs: 0 };
  put(doc, "music", [{ ...song, durationMs: talkMs + 15_000 }]);
  return { doc, files, transcripts: new Map([["talk", readSubtitles(at("talk.srt"))]]) };
}

/** Subtitles say when a line is spoken. Its words share that time by their length. */
function readSubtitles(path: string): TranscriptWord[] {
  const blocks = readFileSync(path, "utf8")
    .replaceAll("\r", "")
    .split(/\n\s*\n/);
  return blocks.flatMap((block) => {
    const times = [...block.matchAll(/(\d+):(\d+):(\d+)[,.](\d+)/g)].map(
      ([, h, m, s, ms]) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms),
    );
    const [from, to] = times;
    if (from === undefined || to === undefined) return [];
    const words = block.slice(block.indexOf("-->")).split("\n").slice(1).join(" ").split(/\s+/);
    const said = words.filter(Boolean);
    const letters = said.join("").length + said.length;
    let at = from;
    return said.map((text) => {
      const startMs = Math.round(at);
      at += ((to - from) * (text.length + 1)) / letters;
      return { text, startMs, endMs: Math.round(at) };
    });
  });
}
