import { isSourced } from "@picassio/core";
import { z } from "zod";
import { Draft } from "../draft.ts";
import { fetchSound } from "../free-sound.ts";
import { cutsOf, readMusic, startOnBeat } from "../music.ts";
import { Time } from "../time.ts";
import { addMedia } from "./adding.ts";
import { defineTool, refuseInReview } from "./tool.ts";

export const findSound = defineTool({
  name: "find_sound",
  title: "Finding a sound",
  description:
    "Find music, an effect, or the sound of a place for this video among free recordings on the internet, and put it on the timeline. Choose the words from what the user wants and how the video feels, never the same for every video. One that fits is taken by chance, so the same words again bring another one. Music starts so that its beats meet the cuts, stays under every voice, and ends with the video: add it last. Searches are few each day. You cannot hear it: say what you looked for, not how it sounds.",
  input: z.object({
    words: z
      .string()
      .min(2)
      .max(80)
      .describe(
        '2 to 4 English words. Music: feeling, pace, instrument, such as "slow warm piano"',
      ),
    kind: z.enum(["music", "effect", "place"]).describe("place: rain, a street, a crowd"),
    at: Time.optional().describe("When it starts. 0 if not given"),
    seconds: z.number().min(0.05).max(86_400).optional().describe("How long it plays, at most"),
    replace: z
      .string()
      .optional()
      .describe("The sound that it takes the place of, for another tune"),
  }),
  does: "edit",
  async run(session, { words, kind, at, seconds, replace }, signal = new AbortController().signal) {
    refuseInReview(session);
    const old = replace === undefined ? undefined : session.clip(replace);
    const start = old?.clip.startMs ?? (at === undefined ? 0 : session.at(at));
    const { asset, credit } = await fetchSound(session, words, kind, signal);
    let from = 0;
    if (kind === "music") {
      const cuts = cutsOf(session.doc).flatMap((ms) => (ms > start ? [ms - start] : []));
      const { beats, fromMs } = await readMusic(session, asset, signal);
      from = startOnBeat(beats, cuts, fromMs) / 1000;
    }
    if (old && isSourced(old.clip)) {
      const { assetId } = old.clip;
      // A tune that repeats is several clips.
      const clipIds = old.track.clips
        .filter(
          (c) =>
            c.id === old.clip.id || (kind === "music" && isSourced(c) && c.assetId === assetId),
        )
        .map(({ id }) => id);
      const draft = new Draft(session.doc);
      draft.do({ type: "clip.remove", clipIds });
      await session.edit("Take the old sound away", draft.ops);
    }
    const { text } = await addMedia.run(
      session,
      addMedia.input.parse({
        ...{ file: session.assets.of(asset.id), file_from: from, how: "sound" },
        ...{ sound: kind === "music" ? "music" : "sfx", loop: kind !== "effect" },
        ...{ at: start / 1000, seconds },
      }),
      signal,
    );
    return { text: text + credit };
  },
});
