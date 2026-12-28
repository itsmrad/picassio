/**
 * Edits the same footage once in the style of each reference, then measures every result against
 * every reference. A result should be closest to its own reference.
 *   node scripts/bench-style-videos.ts <folder> [reference ...]   edits and measures
 *   node scripts/bench-style-videos.ts <folder> table             prints all results
 *   node scripts/bench-style-videos.ts <folder> draw <to>         draws each result, without pictures
 * With LIVE_AI=1 a model also looks at each reference, as in the app, for about a cent each.
 * The folder holds `references/*.mp4`, and `footage/` with talk.mp4, talk.srt, other.mp4, song.mp4.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emptyProject, type TranscriptWord } from "@picassio/core";
import { type Analysis, analyse } from "../src/style/analyse.ts";
import { distance } from "../src/style/distance.ts";
import type { FieldKey, StyleValues } from "../src/style/fields.ts";
import { type Look, readLook } from "../src/style/measure/look.ts";
import { ABOUT, PARTS, type PartReport, partDistance } from "../src/style/parts.ts";
import { testServer } from "../test/helpers.ts";
import { type Footage, ffmpeg, prove, put, valuesOf } from "../test/style/proof.ts";

const [dir = "bench-style", ...asked] = process.argv.slice(2);
const names = readdirSync(join(dir, "references"))
  .filter((f) => f.endsWith(".mp4"))
  .map((f) => f.replace(/\.mp4$/, ""));
const out = join(dir, "results");
mkdirSync(out, { recursive: true });

/** Values that applying a style does not set, so a change here is not the edit checking itself. */
const NOT_SET: FieldKey[] = [
  ...(["camera.mix", "effects.perMin", "sound.range", "sound.hitsOnCuts"] as const),
  ...(["text.perMin", "voice.wordsPerMin", "hook.text", "hook.speechAtMs"] as const),
];

interface Result {
  name: string;
  style: StyleValues;
  before: StyleValues;
  after: StyleValues;
  notes: string[];
  parts: PartReport[];
  shots: Record<"style" | "before" | "after", Analysis["shots"]>;
}

const server = process.env.LIVE_AI === "1" ? await testServer() : null;
if (server) server.services.config.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

if (asked[0] === "table") table();
else if (asked[0] === "draw") draw(asked[1]!);
else for (const name of asked.length ? asked : names) await bench(name);
await server?.close();

/** What a model sees in the pictures of one video, and what that cost. */
async function look(
  sheet: Buffer,
  about: { times: number[]; durationMs: number; transcript: string | null },
): Promise<Look> {
  const { services, signUp } = server!;
  const { userId: ownerId } = await signUp(`bench${Date.now()}`);
  const context = { ownerId, purpose: "style", runId: ownerId, runLimitUsd: 0.1 };
  const seen = await readLook(services.ai, context, sheet, about);
  console.error(`The look cost $${(await services.spending.runTotal(ownerId)).toFixed(4)}`);
  return seen;
}

async function bench(name: string) {
  const video = join(dir, "references", `${name}.mp4`);
  const analysis = await analyse(video, { ffmpeg, ...(server && { look }) });
  const style = valuesOf(analysis);
  const tall = analysis.height > analysis.width;
  const canvas = { ...(tall ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }) };
  const proof = await prove(out, name, analysis.measures, await realFootage(canvas));
  const { notes, parts, beforeValues: before, afterValues: after } = proof;
  const shots = { style: analysis.shots, before: proof.beforeShots, after: proof.afterShots };
  const result: Result = { name, style, before, after, notes, parts, shots };
  writeFileSync(join(out, `${name}.json`), JSON.stringify(result, null, 1));
  console.log(`${name}: ${proof.before.total} -> ${proof.after.total}`);
  const was = new Map(proof.before.fields.map((f) => [f.key, f.distance]));
  for (const { key, distance } of proof.after.fields) {
    const values = `${JSON.stringify(style[key])} / ${JSON.stringify(after[key])}`;
    console.log(`  ${key.padEnd(24)} ${was.get(key) ?? "-"} -> ${distance}   ${values}`);
  }
  for (const { part, result, why } of parts) {
    const seen = [before, after].map((v) => partDistance(part, style, v)?.toFixed(2) ?? "-");
    console.log(`  part ${part.padEnd(12)} ${result.padEnd(7)} ${seen.join(" -> ")}  ${why ?? ""}`);
  }
  for (const note of notes) console.log(`  note: ${note}`);
}

function table() {
  const results = saved();
  const row = (cells: Array<string | number>) => console.log(`| ${cells.join(" | ")} |`);
  row(["Edited like", "No style", ...results.map((r) => r.name), "Closest to"]);
  row(Array(results.length + 3).fill("---"));
  for (const { name, style, before, after } of results) {
    const each = results.map((r) => ({ to: r.name, far: distance(r.style, after).total }));
    const closest = each.reduce((a, b) => (b.far < a.far ? b : a)).to;
    const none = distance(style, before).total;
    row([name, ...[none, ...each.map((e) => e.far)].map((n) => n.toFixed(2)), closest]);
  }
  console.log("");
  row(["Edited like", "Everything", "Only what the edit does not set"]);
  row(Array(3).fill("---"));
  for (const { name, style, before, after } of results) {
    const cells = [undefined, NOT_SET].map((keys) =>
      [before, after].map((v) => distance(style, v, keys).total.toFixed(2)).join(" to "),
    );
    row([name, ...cells]);
  }
  console.log("");
  row(["Edited like", ...PARTS.map((part) => ABOUT[part].name)]);
  row(Array(PARTS.length + 1).fill("---"));
  for (const { name, style, before, after, parts } of results) {
    const cells = parts.map(({ part, result }) => {
      const [was, is] = [before, after].map((v) => partDistance(part, style, v)?.toFixed(2) ?? "-");
      return result === "closer" || result === "changed"
        ? `${was} to ${is}`
        : result === "left"
          ? "left alone"
          : "no change";
    });
    row([name, ...cells]);
  }
}

function saved(): Result[] {
  const done = names.map((name) => join(out, `${name}.json`)).filter(existsSync);
  return done.map((path) => JSON.parse(readFileSync(path, "utf8")));
}

/** Up to a minute of the reference, and of the footage before and after, as bars of shots. */
function draw(to: string) {
  const [left, wide, minute] = [120, 760, 60_000];
  mkdirSync(to, { recursive: true });
  for (const { name, style, before, after, shots } of saved()) {
    const rows = [
      ["The style", style, shots.style],
      ["Before", before, shots.before],
      ["After", after, shots.after],
    ] as const;
    const body = rows.flatMap(([label, values, list], row) => {
      const y = 14 + row * 58;
      const palette = values["color.palette"] ?? ["#888888"];
      const at = (ms: number) => left + (Math.min(ms, minute) / minute) * wide;
      const bars = list.flatMap(({ startMs, endMs, opensWith }) => {
        if (startMs >= minute) return [];
        const [x, width] = [at(startMs), Math.max(1, at(endMs) - at(startMs) - 2)];
        const soft = !["start", "cut"].includes(opensWith);
        const shape = `x="${x.toFixed(1)}" y="${y}" width="${width.toFixed(1)}" height="30"`;
        return [
          `<rect ${shape} rx="${soft ? 9 : 2}" fill="${palette[0]}" stroke="#888" stroke-width="0.5"/>`,
        ];
      });
      const swatches = palette.map(
        (color, i) =>
          `<rect x="${left + i * 26}" y="${y + 34}" width="24" height="8" fill="${color}" stroke="#888" stroke-width="0.5"/>`,
      );
      const facts = [
        `${((values["pace.shotMs"] ?? 0) / 1000).toFixed(1)} s a shot`,
        `${(values["zoom.punchesPerMin"] ?? 0).toFixed(0)} punch-ins a minute`,
        values["captions.on"] ? "captions" : "no captions",
      ].join(", ");
      return [
        `<text x="0" y="${y + 20}" font-size="14">${label}</text>`,
        ...[...bars, ...swatches],
        `<text x="${left + 140}" y="${y + 43}" font-size="11">${facts}</text>`,
      ];
    });
    const title = `The style, the video before, and the video after: ${name}`;
    const size = `viewBox="0 0 ${left + wide} 186" width="${left + wide}" height="186"`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${size} font-family="sans-serif" fill="#777">\n<title>${title}</title>\n${body.join("\n")}\n</svg>\n`;
    writeFileSync(join(to, `style-${name}.svg`), svg);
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
