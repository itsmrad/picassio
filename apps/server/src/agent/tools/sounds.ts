import {
  AssetRef,
  CHOSEN_SOUNDS,
  chooseMusic,
  clipEnd,
  FILMS,
  type Film,
  findSound,
  isCutToMusic,
  isVisual,
  MUSIC_MOODS,
  musicClips,
  musicStart,
  newId,
  SOUNDS,
  type Sound,
} from "@picassio/core";
import { z } from "zod";
import { Assets } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { Draft } from "../draft.ts";
import { setLevel } from "../level.ts";
import { beatsOf, cutsOf, cutsOnBeat, sayOnBeat } from "../music.ts";
import type { EditSession } from "../session.ts";
import { sec, span, Time } from "../time.ts";
import { quoted } from "../view.ts";
import { defineTool } from "./tool.ts";

/** The shortest that `seconds` can ask for. */
const SHORTEST_MS = 50;

const effects = CHOSEN_SOUNDS.filter((s) => s.kind === "effect")
  .map((s) => `${s.id} (${s.group})`)
  .join(", ");
const music = MUSIC_MOODS.map((mood) => {
  const pieces = CHOSEN_SOUNDS.filter((s) => s.kind === "music" && s.group === mood);
  return `${mood}: ${pieces.map((s) => `${s.id}${s.tempo ? ` ${Math.round(s.tempo)}` : ""}`).join(", ")}`;
}).join("; ");

export const librarySound = defineTool({
  name: "library_sound",
  title: "Adding a sound",
  description: `Add music or a sound effect that comes with Picassio, free for any video. Use it when the user asks for music or a sound and has no file for it, and for a new video. For music, say film, and mood if the film has a clear one: a piece that fits is chosen, starts so that cuts fall on its beats, stays under every voice, and ends with the film. Add it last, when the pictures are in place. You know only its name and mood, so do not say how it sounds. Effects play once; ambience repeats until the video ends. Music by mood, with its beats per minute: ${music}. Effects: ${effects}. When the user names another sound of the app, pass that name.`,
  input: z.object({
    sound: z
      .string()
      .max(64)
      .optional()
      .describe("Its name from the list, such as pop. Leave it out to have music chosen"),
    film: z
      .enum(FILMS)
      .optional()
      .describe(
        "The kind of film the music is for. In photos, footage, and ad, cuts also move onto the beats",
      ),
    mood: z.enum(MUSIC_MOODS).optional(),
    rise_at: Time.optional().describe(
      "Music: when it should lift, such as where the answer or the product is shown",
    ),
    at: Time.optional().describe("When it starts. 0 if not given"),
    seconds: z.number().min(0.05).max(86_400).optional().describe("How long it plays, at most"),
  }),
  does: "edit",
  async run(session, input, signal = new AbortController().signal) {
    const sound = input.sound ? named(input.sound) : chosen(session, input);
    const isMusic = sound.kind === "music";
    const role = isMusic ? "music" : "sfx";
    const at = input.at === undefined ? 0 : session.at(input.at);
    // Sound stops with the picture, if there is one yet.
    const pictureEnd = Math.max(
      0,
      ...session.doc.tracks.flatMap((t) => t.clips.filter(isVisual).map(clipEnd)),
    );
    const left = pictureEnd ? pictureEnd - at : Number.POSITIVE_INFINITY;
    if (left < SHORTEST_MS) {
      throw new AppError(
        422,
        "past_end",
        `The picture ends at ${sec(pictureEnd)}s, so nothing would be heard over it. Start the sound earlier.`,
      );
    }
    const longest = sound.loop && pictureEnd ? left : Math.min(left, sound.durationMs);
    const wanted = input.seconds === undefined ? longest : Math.round(input.seconds * 1000);
    const lengthMs = Math.min(longest, wanted);
    const cutsMs = cutsOf(session.doc).flatMap((ms) =>
      ms > at && ms < at + lengthMs ? [ms - at] : [],
    );
    const riseMs =
      input.rise_at === undefined ? undefined : Math.max(0, session.at(input.rise_at) - at);
    const follows = isMusic && (cutsMs.length > 0 || riseMs !== undefined);
    const inMs = follows ? musicStart(sound, { cutsMs, riseMs }) : 0;
    const pieces = musicClips(sound, lengthMs, inMs);

    const { ownerId, projectId } = session.options;
    const asset = await session.services.assets.addSound(ownerId, sound.id, projectId);
    if (!session.library.some((a) => a.id === asset.id)) session.library.unshift(asset);
    const draft = new Draft(session.doc);
    if (!draft.doc.assets[asset.id]) {
      draft.do({ type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) });
    }
    const end = at + lengthMs;
    const others = session.doc.tracks
      .filter((t) => t.role === "music" && !t.muted)
      .flatMap((t) => t.clips.filter((c) => c.startMs < end && clipEnd(c) > at));
    const track = draft.trackFor(role, at, lengthMs);
    const clips = pieces.map((piece) => ({
      type: "audio" as const,
      id: newId("clip"),
      assetId: asset.id,
      name: asset.name,
      ...piece,
      startMs: at + piece.startMs,
    }));
    draft.do(...clips.map((clip) => ({ type: "clip.add" as const, trackId: track.id, clip })));
    const ids = clips.map((clip) => clip.id);
    const level = await setLevel(session, draft, asset, ids, signal);
    const fits =
      isMusic && isCutToMusic(input.film)
        ? cutsOnBeat(session, draft, await beatsOf(session, draft.doc, signal))
        : undefined;
    const change = await session.edit(`Add ${sound.name}`, draft.ops);
    const both =
      isMusic && others.length
        ? ` Other music plays at the same time: ${others.map((c) => session.clips.of(c.id)).join(", ")}. If the new one replaces it, delete that with arrange.`
        : "";
    return {
      text: `Added ${quoted(sound.name)}, ${sound.group} ${isMusic ? "music" : "sound"}, at ${span(at, end)}${pieces.length > 1 ? `, repeated to fill ${sec(lengthMs)}s` : ""}. ${change}${level}${fits?.cuts ? ` ${sayOnBeat(fits)}` : ""}${both}`,
    };
  },
});

function named(name: string): Sound {
  const called = name.trim().toLowerCase();
  const sound = findSound(called) ?? SOUNDS.find((s) => s.name.toLowerCase() === called);
  if (sound) return sound;
  throw new AppError(404, "not_found", `No sound "${name}". Use one from the list.`);
}

/** Music that fits. Pieces that are in the project already were heard and not wanted, or are taken. */
function chosen(session: EditSession, { film, mood }: { film?: Film; mood?: string }): Sound {
  if (!film && !mood) {
    throw new AppError(422, "no_sound", "Say which sound, or for music which film or mood.");
  }
  const { projectId } = session.options;
  const names = new Set(Object.values(session.doc.assets).map((a) => a.name));
  const not = CHOSEN_SOUNDS.filter((s) => names.has(s.name)).map((s) => s.id);
  return chooseMusic(CHOSEN_SOUNDS, { film, mood, seed: projectId, not });
}

export const cutsToMusic = defineTool({
  name: "cuts_on_beat",
  title: "Putting cuts on the beat",
  description:
    "Move the cuts onto the beats of the music that is on the timeline, also the user's own. Each cut moves by less than half a second, and the video stays as long as it is. Cuts where somebody speaks stay. Use it after the order and length of the clips are final. library_sound does it by itself for photos, footage, and ad.",
  input: z.object({}),
  does: "edit",
  async run(session, _input, signal = new AbortController().signal) {
    const beats = await beatsOf(session, session.doc, signal);
    if (!beats.length) {
      throw new AppError(
        422,
        "no_beat",
        "There is no music with a clear beat on the timeline. Add some with library_sound first.",
      );
    }
    const draft = new Draft(session.doc);
    const fits = cutsOnBeat(session, draft, beats);
    if (!fits.cuts) return { text: "There are no cuts between main clips." };
    if (!fits.moved) return { text: `Nothing changed. ${sayOnBeat(fits)}` };
    const change = await session.edit("Put cuts on the beat", draft.ops);
    return { text: `${sayOnBeat(fits)} ${change}` };
  },
});
