import { AssetRef, clipEnd, findSound, isVisual, newId, SOUNDS, soundClips } from "@picassio/core";
import { z } from "zod";
import { Assets } from "../../assets/service.ts";
import { AppError } from "../../errors.ts";
import { Draft } from "../draft.ts";
import { sec, span, Time } from "../time.ts";
import { quoted } from "../view.ts";
import { defineTool } from "./tool.ts";

/** The shortest that `seconds` can ask for. */
const SHORTEST_MS = 50;

const list = (kind: "music" | "effect") =>
  SOUNDS.filter((s) => s.kind === kind)
    .map((s) => `${s.id} (${s.group})`)
    .join(", ");

export const librarySound = defineTool({
  name: "library_sound",
  title: "Adding a sound",
  description: `Add music or a sound effect that comes with Picassio, free for any video. Use it when the user asks for music or a sound and has no file for it. You know only its name and mood, so do not say how it sounds. Music and ambience repeat until the video ends; other effects play once. Music: ${list("music")}. Effects: ${list("effect")}.`,
  input: z.object({
    sound: z.string().max(64).describe("Its name from the list, such as easy-stroll"),
    at: Time.optional().describe("When it starts. 0 if not given"),
    seconds: z.number().min(0.05).max(86_400).optional().describe("How long it plays, at most"),
  }),
  does: "edit",
  async run(session, input) {
    const sound = findSound(input.sound);
    if (!sound) {
      throw new AppError(404, "not_found", `No sound "${input.sound}". Use one from the list.`);
    }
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
    const pieces = soundClips(sound, lengthMs);
    const last = pieces.at(-1)!;
    last.durationMs = Math.min(last.durationMs, lengthMs - last.startMs);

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
    draft.do(
      ...pieces.map((piece) => ({
        type: "clip.add" as const,
        trackId: track.id,
        clip: {
          type: "audio" as const,
          id: newId("clip"),
          assetId: asset.id,
          name: asset.name,
          ...piece,
          startMs: at + piece.startMs,
          ...(isMusic && { gainDb: -6 }),
          ...(sound.loop &&
            piece === last && { fadeOutMs: Math.min(1500, Math.floor(piece.durationMs / 2)) }),
        },
      })),
    );
    const change = await session.edit(`Add ${sound.name}`, draft.ops);
    const both =
      isMusic && others.length
        ? ` Other music plays at the same time: ${others.map((c) => session.clips.of(c.id)).join(", ")}. If the new one replaces it, delete that with arrange.`
        : "";
    const loud =
      isMusic &&
      !session.doc.audio.ducking.enabled &&
      session.words().some((w) => w.startMs < end && w.endMs > at)
        ? " Someone speaks meanwhile, and the music does not get quieter for it. If it should play under the voice, set lower_music_under_speech with the sound tool."
        : "";
    return {
      text: `Added ${quoted(sound.name)}, ${sound.group} ${isMusic ? "music" : "sound"}, at ${span(at, end)}${pieces.length > 1 ? `, repeated to fill ${sec(lengthMs)}s` : ""}. ${change}${both}${loud}`,
    };
  },
});
