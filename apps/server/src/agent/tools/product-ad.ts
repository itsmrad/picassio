import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AssetRef,
  CHOSEN_SOUNDS,
  type ClipInput,
  Color,
  findSound,
  newId,
  type Sound,
} from "@picassio/core";
import { parseGraphic } from "@picassio/graphics";
import { z } from "zod";
import { madeUp, worn } from "../../ad/claims.ts";
import { type Feel, nightOf, themeOf } from "../../ad/colors.ts";
import { type AdPicture, type AdShot, planAd } from "../../ad/plan.ts";
import { type Asset, Assets } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { lookAt } from "../../media/export.ts";
import type { Services } from "../../services.ts";
import { decode, findBeats } from "../../style/measure/sound.ts";
import { Draft } from "../draft.ts";
import { setLevel } from "../level.ts";
import type { EditSession } from "../session.ts";
import { sec, span } from "../time.ts";
import { quoted } from "../view.ts";
import { defineTool } from "./tool.ts";

const part = z.number().min(0).max(1);
const Spot = z.object({ x: part, y: part });
const Text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max + 4);

const steady = CHOSEN_SOUNDS.filter((s) => s.kind === "music" && s.tempo);
const MUSIC: Record<Feel, string> = {
  warm: "looking-back",
  bold: "night-skate",
  clean: "good-news",
};
/** A picture so much taller than wide is of a phone's screen. */
const SCREEN = 1.9;
/** A program waits a minute for a tool. The ad is made by then, so it is only not shown. */
const LOOK_MS = 25_000;

export const productAd = defineTool({
  name: "product_ad",
  title: "Making the ad",
  description:
    'Make a whole short ad from 1 to 6 pictures of a product, a shop, or an app: large moving pictures in colours taken from them, one promise, true points, the price, what to do next, and music with every cut on its beat. Look at the pictures first (look with files), so that you can say where the product is. Calling it again makes the ad again with your changes. Write like the maker of the thing would, in the language of the user. Only what the user said or a picture clearly shows: no invented numbers, reviews, materials, offers, or deadlines. If a picture shows the name or label of another maker, keep it out of the boxes and tell the user. If they gave no price, leave it out. If they did not say where to buy, use an action such as "Message to order" and ask for the shop\'s name in your answer.',
  input: z.object({
    pictures: z
      .array(
        z.object({
          file: z.string(),
          product: z
            .object({ x: part, y: part, w: part, h: part })
            .describe(
              "Box around the one product to show: its middle (x, y) and size (w, h), as parts of the whole picture. 0,0 is top left",
            ),
          detail: Spot.optional().describe(
            "A spot worth a close look: the middle of a flame, the rim of a hot cup, a label, a button on a screen. Be exact",
          ),
          alive: z
            .enum(["flame", "steam", "tap"])
            .optional()
            .describe(
              "What would move at the detail in real life, and is then made to move: a burning flame, steam from something hot, a finger on a button. Leave out if nothing would",
            ),
        }),
      )
      .min(1)
      .max(6)
      .describe(
        "First the one in which something goes on: lit, poured, worn, held, or the trouble it ends. It opens and closes the ad, filling the frame",
      ),
    hook: Text(40).describe(
      "Stands on the first picture and says what the picture does not: a moment in the buyer's day that this product fits, such as Power cut? Light this. Not a mood that fits any product, and never the product's name. 3 to 6 words. *Stars* colour the word that matters",
    ),
    promise: Text(40).describe("The one thing they get. 2 to 6 words"),
    points: z
      .array(
        z.object({
          text: Text(40),
          file: z.string().optional().describe("The picture that shows just this"),
        }),
      )
      .max(3)
      .default([])
      .describe(
        "Other true things worth knowing, 1 to 4 words each. Fewer is better. Each needs a picture that shows it",
      ),
    price: Text(14).optional().describe('As a shop writes it: "₹499", "$20", "Free"'),
    price_title: Text(24).optional().describe('Above the price. "Yours for" if not given'),
    name: Text(30).describe(
      "The shop, brand, or app. Without one, what it is: Handmade candles. The first picture says it too, with the price",
    ),
    note: Text(60).optional().describe("Under the name: where to get it, if the user said so"),
    action: Text(24).describe("What to do next, on a button: Message to order"),
    seconds: z.number().min(6).max(45).default(20),
    feel: z
      .enum(["warm", "bold", "clean"])
      .describe(
        "warm: handmade, food, home. bold: sport, street, sales. clean: apps, beauty, tech",
      ),
    color: Color.optional().describe("#rrggbb of the brand, only if the user gave one"),
    music: z
      .enum(steady.map((s) => s.id) as [string, ...string[]])
      .optional()
      .describe(
        `Fits the feel if not given. ${steady.map((s) => `${s.id}: ${s.group}`).join(", ")}`,
      ),
    replace: z
      .boolean()
      .default(false)
      .describe("The ad takes the place of other things on the timeline"),
  }),
  does: "edit",
  async run(session, input, signal = new AbortController().signal) {
    const { services, doc } = session;
    const texts = [
      input.hook,
      input.promise,
      ...input.points.map((p) => p.text),
      input.price,
      input.price_title,
    ];
    const written = [...texts, input.name, input.note, input.action].filter((t) => t !== undefined);
    if (session.options.asked !== undefined) {
      const wrong = madeUp(written, session.options.asked);
      if (wrong.length) {
        throw new AppError(
          422,
          "made_up",
          `The user never said this: ${wrong.join(", ")}. An ad may claim only what the seller said. Write those words again without it, or leave them out.`,
        );
      }
    }
    const tired = worn(written);
    if (tired.length) {
      const text = `Every ad says this: ${tired.join(", ")}. Say it as the maker would to a friend.`;
      throw new AppError(422, "worn", text);
    }
    const clips = doc.tracks.flatMap((t) => t.clips);
    if (!input.replace && clips.some((c) => c.type !== "audio" && !isAd(c))) {
      const text =
        "There is something else on the timeline. If the ad should take its place, call again with replace: true. Undo brings it back.";
      throw new AppError(409, "not_empty", text);
    }

    const files = await Promise.all(input.pictures.map((p) => session.file(p.file)));
    const bad = files.find((a) => a.kind !== "image" || a.status !== "ready" || !a.width);
    if (bad) {
      const why = bad.kind === "image" ? "not ready yet" : "not a picture";
      throw new AppError(422, "no_picture", `${quoted(bad.name)} is ${why}.`);
    }
    const pictures = input.pictures.map(
      ({ product, detail, alive }, i): AdPicture => ({
        ...{ id: files[i]!.id, width: files[i]!.width!, height: files[i]!.height! },
        product: { ...product, w: Math.max(0.02, product.w), h: Math.max(0.02, product.h) },
        ...(detail && { detail, ...(alive && { alive }) }),
        isScreen: files[i]!.height! / files[i]!.width! >= SCREEN,
      }),
    );
    const lengthMs = Math.round(input.seconds * 1000);
    const music = findSound(input.music ?? MUSIC[input.feel])!;
    const [{ inMs, beats }, pixels] = await Promise.all([
      stretchOf(session, music, lengthMs, signal),
      pixelsOf(services, files, signal),
    ]);
    const theme = themeOf(pixels, input.feel, input.color);
    const words = {
      ...{ hook: input.hook, promise: input.promise },
      points: input.points.map(({ text, file }) => ({
        text,
        ...(file && { image: session.assets.find(file) }),
      })),
      ...{ price: input.price, priceTitle: input.price_title },
      ...{ name: input.name, note: input.note, action: input.action },
    };
    const { shots, left } = planAd(words, pictures, beats, lengthMs, {
      swapped: isSwapped(session.options.projectId),
      night: nightOf(theme),
    });

    const draft = new Draft(doc);
    const old = doc.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id));
    if (old.length) draft.do({ type: "clip.remove", clipIds: old, ripple: "none" });
    const add = (asset: Asset) => {
      if (draft.doc.assets[asset.id]) return;
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
    };
    files.forEach(add);
    const main = draft.doc.tracks.find((t) => t.role === "main")!;
    for (const [i, shot] of shots.entries()) {
      const { startMs, durationMs } = shot;
      const graphic = graphicOf(shot, theme, i);
      const name = NAMES[shot.part];
      const clip: ClipInput = {
        type: "graphic",
        id: newId("clip"),
        name,
        startMs,
        durationMs,
        graphic,
      };
      draft.do({ type: "clip.add", trackId: main.id, clip });
    }
    const guess = await addSounds(session, draft, shots, { music, inMs, lengthMs }, signal);
    const change = await session.edit("Make an ad", draft.ops);
    const seen = await stills(session, shots, signal);
    const lines = shots.map(
      (s) => `${span(s.startMs, s.startMs + s.durationMs)} ${NAMES[s.part].toLowerCase()}`,
    );
    return {
      text: [
        `Made an ad of ${sec(lengthMs)}s with ${quoted(music.name)}, cut on its beat: ${lines.join(", ")}. ${change}${guess}`,
        left.length > 0 && `No time was left for: ${left.map((t) => quoted(t)).join(", ")}.`,
        seen.length
          ? "This is how it looks. Is each product whole, large, and free of words, and does what moves sit on its spot? If a box or spot was wrong, call again with a better one. When you answer, ask for the one picture or fact that would help this ad most, such as hands at work, or a scent."
          : "Look at the shots with look before you say it is ready.",
      ]
        .filter(Boolean)
        .join("\n"),
      said: `Made an ad of ${sec(lengthMs)} seconds`,
      ...(seen.length && { images: seen }),
    };
  },
});

const NAMES: Record<AdShot["part"], string> = {
  hook: "First look",
  promise: "Promise",
  point: "Point",
  run: "Quick cut",
  price: "Price",
  end: "What to do next",
};

/** The same for a project each time, so that an ad made again keeps its look. */
const isSwapped = (projectId: string) =>
  [...projectId].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 2 === 1;

const isAd = (clip: { type: string; graphic?: Record<string, unknown> }) =>
  clip.type === "graphic" && clip.graphic?.template === "product";

function graphicOf({ content, variant, ground, beats }: AdShot, theme: object, seed: number) {
  const spec = { template: "product", variant, theme, ground, content, beats, seed };
  const parsed = parseGraphic(spec);
  if (parsed.ok) return { ...parsed.spec };
  throw new AppError(422, "bad_ad", `This does not work:\n${parsed.problems.join("\n")}`);
}

/** The first stretch of the music that is about as full as its fullest, and the beats in it. */
async function stretchOf(
  session: EditSession,
  sound: Sound,
  lengthMs: number,
  signal: AbortSignal,
) {
  const samples = await heard(session, sound, signal);
  const all = await beatsOf(sound, samples);
  const rate = samples.length / (sound.durationMs / 1000);
  const loud = (fromMs: number) => {
    let sum = 0;
    let count = 0;
    const end = Math.min(samples.length, ((fromMs + lengthMs) / 1000) * rate);
    for (let i = Math.floor((fromMs / 1000) * rate); i < end; i += 50, count++)
      sum += samples[i]! ** 2;
    return count ? sum / count : 0;
  };
  // It starts on every fourth beat at most, and early enough to last.
  const starts = all.filter((ms, i) => i % 4 === 0 && ms + lengthMs <= sound.durationMs - 500);
  const most = Math.max(...starts.map(loud));
  const inMs = starts.find((ms) => loud(ms) >= most * 0.85) ?? 0;
  return { inMs, beats: all.map((ms) => ms - inMs).filter((ms) => ms >= 0 && ms <= lengthMs) };
}

async function heard(session: EditSession, sound: Sound, signal: AbortSignal) {
  const { services, options } = session;
  const asset = await services.assets.addSound(options.ownerId, sound.id, options.projectId);
  if (!session.library.some((a) => a.id === asset.id)) session.library.unshift(asset);
  return withFile(services, asset, signal, (path) => decode(services.ffmpeg, path, signal));
}

const known = new Map<string, Promise<number[]>>();
/** Heard once for each piece. The tempo we know helps out where no beat is found. */
async function beatsOf({ id, tempo, durationMs }: Sound, samples: Float32Array) {
  const found = known.get(id) ?? findBeats(samples);
  known.set(id, found);
  const beats = await found;
  if (beats.length > 8 || !tempo) return beats;
  return Array.from({ length: Math.floor((durationMs * tempo) / 60_000) }, (_, i) =>
    Math.round((i * 60_000) / tempo),
  );
}

async function withFile<T>(
  { assets, storage }: Services,
  asset: Asset,
  signal: AbortSignal,
  use: (path: string) => Promise<T>,
): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "picassio-ad-"));
  try {
    const path = join(folder, "original");
    await storage.getFile(assets.fileKey(asset, "original"), path, signal);
    return await use(path);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** A few thousand pixels of all pictures together. */
async function pixelsOf(services: Services, files: Asset[], signal: AbortSignal) {
  const small = ["-frames:v", "1", "-vf", "scale=48:48", "-pix_fmt", "rgb24", "-f", "rawvideo"];
  const parts = await Promise.all(
    files.map((asset) =>
      withFile(services, asset, signal, async (path) => {
        const { stdout } = await services.ffmpeg.run(["-i", path, ...small, "pipe:1"], { signal });
        return stdout;
      }),
    ),
  );
  return new Uint8Array(Buffer.concat(parts));
}

/** Music to the end, a rise into the price, a hit as it lands, and a bell for the last picture. */
async function addSounds(
  session: EditSession,
  draft: Draft,
  shots: AdShot[],
  { music, inMs, lengthMs }: { music: Sound; inMs: number; lengthMs: number },
  signal: AbortSignal,
) {
  const price = shots.find((s) => s.part === "price");
  const end = shots.at(-1)!;
  const rise = findSound("riser")!;
  const riseMs = Math.min(rise.durationMs, price?.startMs ?? 0);
  const wanted = [
    { sound: music, role: "music" as const, startMs: 0, inMs, durationMs: lengthMs },
    ...(price
      ? [
          {
            ...{ sound: rise, role: "sfx" as const, startMs: price.startMs - riseMs },
            ...{ inMs: rise.durationMs - riseMs, durationMs: riseMs },
          },
          // The tag lands a moment after the cut.
          { sound: findSound("hit-deep")!, role: "sfx" as const, startMs: price.startMs + 300 },
        ]
      : []),
    { sound: findSound("chime")!, role: "sfx" as const, startMs: end.startMs },
  ];
  let guess = "";
  for (const { sound, role, startMs, ...cut } of wanted) {
    const { ownerId, projectId } = session.options;
    const asset = await session.services.assets.addSound(ownerId, sound.id, projectId);
    if (!session.library.some((a) => a.id === asset.id)) session.library.unshift(asset);
    if (!draft.doc.assets[asset.id]) {
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
    }
    const durationMs = Math.min(cut.durationMs ?? sound.durationMs, lengthMs - startMs);
    if (durationMs < 60) continue;
    const id = newId("clip");
    const track = draft.trackFor(role, startMs, durationMs);
    const clip = {
      type: "audio" as const,
      id,
      assetId: asset.id,
      name: asset.name,
      startMs,
      durationMs,
    };
    draft.do({ type: "clip.add", trackId: track.id, clip: { ...clip, inMs: cut.inMs ?? 0 } });
    guess ||= await setLevel(session, draft, asset, [id], signal);
  }
  return guess;
}

/** The shots with words, as they look once everything has landed. */
async function stills(session: EditSession, shots: AdShot[], signal: AbortSignal) {
  const worded = shots.filter((s) => s.part !== "run").slice(-5);
  // The opening comes twice: a viewer stays or leaves in its first moment.
  const shown = [shots[0]!, ...worded];
  const times = [450, ...worded.map((s) => Math.round(s.startMs + s.durationMs * 0.85))];
  const { ownerId, projectId } = session.options;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(LOOK_MS)]);
  try {
    const pictures = await lookAt(
      session.services,
      { doc: session.doc, ownerId, projectId, times },
      limit,
    );
    return pictures.map((data, i) => ({
      ...{ mime: "image/jpeg", data },
      caption: `${NAMES[shown[i]!.part]}, at ${sec(times[i]!)}s:`,
    }));
  } catch (error) {
    if (signal.aborted) throw error;
    return [];
  }
}
