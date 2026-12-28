import {
  type Clip,
  Color,
  clipEnd,
  isSourced,
  isVisual,
  type Keyframe,
  mergeRanges,
  newId,
  type Range,
  TransitionType,
} from "@picassio/core";
import { z } from "zod";
import { AppError } from "../../errors.ts";
import { Draft } from "../draft.ts";
import { retime } from "../retime.ts";
import type { EditSession } from "../session.ts";
import { sec, span, Time } from "../time.ts";
import { clipLine } from "../view.ts";
import { sideEffects, withTheirSound } from "./cutting.ts";
import { defineTool } from "./tool.ts";

const Clips = z
  .array(z.string())
  .min(1)
  .max(500)
  .describe('Short names of clips, "track:main" for every clip on a track, or "all"');
const db = z.number().min(-60).max(24);

/** Tracks that carry the story. Changing their length moves everything after them. */
const leads = (role: string) => role === "main" || role === "voice";

export const listed = (session: EditSession, clips: Clip[]) =>
  clips.length > 6
    ? `${clips.length} clips`
    : clips.map((c) => session.clips.of(c.id)).join(", ") || "no clips";

export const changeClips = defineTool({
  name: "change_clips",
  title: "Changing clips",
  description:
    "Change how clips look, sound, or play. Give only what should change. Speeding up or trimming a clip on the main track moves everything after it, so there is no gap.",
  input: z.object({
    clips: Clips,
    speed: z.number().min(0.1).max(10).optional().describe("1 is normal, 2 is twice as fast"),
    trim_start: z
      .number()
      .optional()
      .describe("Seconds to cut off the start. Negative brings back footage"),
    trim_end: z.number().optional().describe("Seconds to cut off the end. Negative brings back"),
    duration: z.number().min(0.05).optional().describe("New length in seconds"),
    in_place: z
      .boolean()
      .optional()
      .describe(
        "With speed or duration: the clip keeps its start and its length, or gets the new one, and nothing else moves. For a picture under a voice, which would be cut otherwise",
      ),
    volume_db: db.optional().describe("Exact volume; 0 is as recorded"),
    volume_change_db: z.number().min(-60).max(60).optional().describe("Louder or quieter by this"),
    mute: z.boolean().optional(),
    fade_in: z
      .number()
      .min(0)
      .max(30)
      .optional()
      .describe(
        "Seconds. Fades picture and sound up from black; for music, the sound. With several clips, only the first fades in and only the last fades out",
      ),
    fade_out: z.number().min(0).max(30).optional(),
    fill: z
      .boolean()
      .optional()
      .describe("true fills the frame and crops the edges, false shows the whole picture"),
    x: z.number().min(-2).max(3).optional().describe("Centre, 0 left to 1 right"),
    y: z.number().min(-2).max(3).optional().describe("Centre, 0 top to 1 bottom"),
    scale: z.number().min(0.01).max(20).optional(),
    rotation: z.number().min(-3600).max(3600).optional(),
    opacity: z.number().min(0).max(1).optional(),
    corner_radius: z.number().min(0).max(0.5).optional(),
    slow_zoom: z.enum(["in", "out", "none"]).optional(),
    color: z
      .object({
        brightness: z.number().min(-1).max(1),
        contrast: z.number().min(-1).max(1),
        saturation: z.number().min(-1).max(1).describe("-1 is black and white"),
        temperature: z.number().min(-1).max(1).describe("Above 0 is warmer"),
        vignette: z.number().min(0).max(1),
        grain: z.number().min(0).max(1),
        blur: z.number().min(0).max(100),
      })
      .partial()
      .optional()
      .describe("0 is unchanged. 0.1 is gentle, 0.3 strong"),
    remove_color: z
      .object({
        color: Color,
        amount: z.number().min(0).max(1).describe("Normally 0.4"),
        softness: z.number().min(0).max(1).describe("Of the edge. Normally 0.5, more for hair"),
        spill: z.number().min(0).max(1).describe("1 takes all of the green shine off the edges"),
      })
      .partial()
      .nullable()
      .optional()
      .describe(
        'Makes one colour of a video or picture see-through, such as a green screen: {"color": "#00b140"}. The clips on lower tracks show there, so put the new background below. Take the colour from what `look` shows. Raise amount when some of it is left, lower it when the person gets holes. White, gray, and black leave a pale or dark outline that no setting takes off, so say so when you remove one. null puts it back',
      ),
  }),
  does: "edit",
  async run(session, input) {
    const picked = session.pick(input.clips);
    const clips = picked.map((p) => p.clip);
    const draft = new Draft(session.doc);
    const notes: string[] = [];

    for (const { clip, track } of picked) {
      const same = picked.filter((p) => p.track.id === track.id).map((p) => p.clip.startMs);
      const change = appearance(clip, {
        ...input,
        fade_in: clip.startMs === Math.min(...same) ? input.fade_in : undefined,
        fade_out: clip.startMs === Math.max(...same) ? input.fade_out : undefined,
      });
      if (Object.keys(change).length) {
        draft.do({ type: "clip.update", clipId: clip.id, patch: change });
      }
    }
    if (input.in_place && (input.trim_start ?? input.trim_end) !== undefined) {
      throw new AppError(422, "not_both", "in_place goes with speed or duration, not with a trim.");
    }
    if (clips.some((clip) => isSlowed(session, clip, input.speed ?? 1))) {
      const text = `Nothing changed. ${NOT_SLOWER} start earlier in the file.`;
      throw new AppError(422, "slower", text);
    }
    if (input.in_place) inPlace(session, draft, clips, input);
    else if (input.speed !== undefined) {
      const { speed } = input;
      const moving = clips.filter((c) => isSourced(c) && c.speed !== speed);
      if (!clips.some(isSourced)) {
        throw new AppError(422, "no_speed", "Only video and sound clips have a speed.");
      }
      setSpeed(session, draft, moving, speed);
    }
    if (!input.in_place) trimClips(draft, picked, input);
    if (input.remove_color !== undefined && !clips.some(hasPicture)) {
      throw new AppError(
        422,
        "no_picture",
        "Only video and picture clips can have a colour removed.",
      );
    }

    const doing = [
      input.speed !== undefined && `speed ${input.speed}x`,
      input.trim_start !== undefined && "trim start",
      input.trim_end !== undefined && "trim end",
      input.duration !== undefined && `length ${input.duration}s`,
      (input.volume_db ?? input.volume_change_db) !== undefined && "volume",
      input.mute !== undefined && (input.mute ? "mute" : "unmute"),
      (input.fade_in ?? input.fade_out) !== undefined && "fades",
      input.fill !== undefined && (input.fill ? "fill frame" : "fit frame"),
      (input.x ?? input.y ?? input.scale ?? input.rotation) !== undefined && "position",
      input.opacity !== undefined && "opacity",
      input.corner_radius !== undefined && "corners",
      input.slow_zoom !== undefined && "slow zoom",
      input.color && "colour",
      input.remove_color !== undefined &&
        (input.remove_color ? "remove a colour" : "put colour back"),
    ].filter(Boolean);
    if (!doing.length && !draft.ops.length) {
      throw new AppError(422, "nothing_given", "Say what to change about the clips.");
    }
    // An undo takes back everything since the last message, so this is refused before it is done.
    const lost = session.unheard(draft.doc);
    if (lost && lost !== session.unheard() && picked.every((p) => p.track.role !== "voice")) {
      const text = `Nothing changed, because this would cut words out of the voice under it: ${lost}. Do the same with in_place: true.`;
      throw new AppError(409, "cuts_voice", text);
    }
    const change = await session.edit(`Change ${doing.join(", ")}`, draft.ops);
    if (clips.length <= 3 && draft.ops.length) {
      for (const { id } of clips) {
        const now = session.doc.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
        if (now) notes.push(clipLine(session, now));
      }
    }
    return {
      text: `Changed ${listed(session, clips)}: ${doing.join(", ")}. ${change}${notes.length ? `\nNow: ${notes.join("\n")}` : ""}`,
    };
  },
});

type Changes = {
  volume_db?: number;
  volume_change_db?: number;
  mute?: boolean;
  fade_in?: number;
  fade_out?: number;
  fill?: boolean;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
  corner_radius?: number;
  slow_zoom?: "in" | "out" | "none";
  color?: object;
  remove_color?: object | null;
};

const hasPicture = (clip: Clip) => clip.type === "video" || clip.type === "image";

/** The parts of a change that a clip of this type has. A picture has no volume, a song no colour. */
function appearance(clip: Clip, input: Changes): Record<string, unknown> {
  const change: Record<string, unknown> = {};
  if (isSourced(clip)) {
    if (input.volume_db !== undefined) change.gainDb = input.volume_db;
    if (input.volume_change_db !== undefined) {
      change.gainDb = Math.min(24, Math.max(-60, clip.gainDb + input.volume_change_db));
    }
    if (input.mute !== undefined) change.muted = input.mute;
    if (input.fade_in !== undefined) change.fadeInMs = Math.round(input.fade_in * 1000);
    if (input.fade_out !== undefined) change.fadeOutMs = Math.round(input.fade_out * 1000);
  }
  if (clip.type === "caption" || !isVisual(clip)) return change;
  const transform: Record<string, unknown> = {};
  if (input.fill !== undefined) transform.fit = input.fill ? "cover" : "contain";
  if (input.corner_radius !== undefined) transform.radius = input.corner_radius;
  for (const key of ["x", "y", "scale", "rotation", "opacity"] as const) {
    if (input[key] !== undefined) transform[key] = input[key];
  }
  const keyframes: Partial<Record<"scale" | "opacity", Keyframe[]>> = {};
  if ((input.fade_in ?? input.fade_out) !== undefined) {
    keyframes.opacity = fadeFrames(clip, input);
  }
  if (input.slow_zoom) {
    const base = input.scale ?? clip.transform.scale;
    const [from, to] = input.slow_zoom === "in" ? [base, base * 1.15] : [base * 1.15, base];
    keyframes.scale =
      input.slow_zoom === "none"
        ? []
        : [
            { atMs: clip.offsetMs, value: from, ease: "linear" },
            { atMs: clip.offsetMs + clip.durationMs, value: to, ease: "linear" },
          ];
  }
  if (Object.keys(keyframes).length) transform.keyframes = keyframes;
  if (Object.keys(transform).length) change.transform = transform;
  if (input.color) change.color = input.color;
  if (input.remove_color !== undefined && hasPicture(clip)) change.removeColor = input.remove_color;
  return change;
}

/** Opacity over a clip with the asked fades. A side that was not asked for keeps what it had. */
function fadeFrames(
  clip: Exclude<Clip, { type: "audio" | "caption" }>,
  { fade_in, fade_out, opacity }: Changes,
): Keyframe[] {
  const full = opacity ?? clip.transform.opacity;
  const start = clip.offsetMs;
  const end = start + clip.durationMs;
  const middle = start + clip.durationMs / 2;
  const had = clip.transform.keyframes.opacity ?? [];
  const length = (seconds: number) => Math.min(Math.round(seconds * 1000), clip.durationMs / 2);
  const inTo = Math.round(start + length(fade_in ?? 0));
  const outFrom = Math.round(end - length(fade_out ?? 0));
  const frame = (atMs: number, value: number): Keyframe => ({ atMs, value, ease: "linear" });

  // A fade that is as long as half the clip meets the other one in the middle.
  let before = had.filter((k) => k.atMs <= middle);
  let after = had.filter((k) => k.atMs >= middle);
  // After a trim, a fade can reach past the middle. Without its other end, the clip stays black.
  if (before.at(-1)?.value === 0) before = had.slice(0, before.length + 1);
  if (after[0]?.value === 0) after = had.slice(Math.max(0, had.length - after.length - 1));

  if (fade_in !== undefined) before = fade_in ? [frame(start, 0), frame(inTo, full)] : [];
  else if (fade_out) before = before.filter((k) => k.atMs <= outFrom);
  if (fade_out !== undefined) after = fade_out ? [frame(outFrom, full), frame(end, 0)] : [];
  else if (fade_in) after = after.filter((k) => k.atMs >= inTo);
  const known = new Set(before.map((k) => k.atMs));
  return [...before, ...after.filter((k) => !known.has(k.atMs))].sort((a, b) => a.atMs - b.atMs);
}

const NOT_SLOWER =
  "Do not slow it down to fill the time: give the rest of the time to a second view or to the next shot, or make the clip again as long as its sentence, or";
/** In a film that is being made, a slow clip is one that was ordered too short. */
const isSlowed = ({ library, options }: EditSession, clip: Clip, speed: number) =>
  !!options.isBuilding &&
  clip.type === "video" &&
  speed < 1 &&
  !!library.find((a) => a.id === clip.assetId)?.generation;

/** Only the clip itself changes, so that the voice, music, and captions stay in step. */
function inPlace(
  session: EditSession,
  draft: Draft,
  clips: Clip[],
  { speed, duration }: { speed?: number; duration?: number },
) {
  for (const clip of clips) {
    const durationMs = duration === undefined ? clip.durationMs : Math.round(duration * 1000);
    if (!isSourced(clip)) {
      draft.do({ type: "clip.update", clipId: clip.id, patch: { durationMs } });
      continue;
    }
    const pace = speed ?? clip.speed;
    const file = session.library.find((a) => a.id === clip.assetId)?.durationMs;
    const left = (file ?? Number.POSITIVE_INFINITY) - clip.inMs;
    if (durationMs * pace > left + 1) {
      const slower = Math.max(0.1, Math.floor((left / durationMs) * 100) / 100);
      const how = isSlowed(session, clip, slower)
        ? `That is less than ${sec(durationMs)}s. ${NOT_SLOWER}`
        : `For ${sec(durationMs)}s, use speed ${slower}, or`;
      const text = `From there, the file has only ${sec(left)}s. ${how} start earlier in the file.`;
      throw new AppError(422, "too_short", text);
    }
    draft.do({ type: "clip.update", clipId: clip.id, patch: { speed: pace, durationMs } });
  }
}

function setSpeed(session: EditSession, draft: Draft, clips: Clip[], speed: number) {
  const ids = withTheirSound(session, clips);
  // Clips can have different speeds now, so each change of pace is its own step.
  const byFactor = new Map<number, string[]>();
  for (const clip of clips) {
    if (!isSourced(clip)) continue;
    const factor = speed / clip.speed;
    byFactor.set(factor, [...(byFactor.get(factor) ?? []), clip.id]);
  }
  for (const [factor, clipIds] of byFactor) {
    const wanted = new Set(clipIds);
    const lead: Range[] = [];
    for (const track of draft.doc.tracks) {
      for (const clip of track.clips) {
        if (!wanted.has(clip.id) || !isSourced(clip)) continue;
        if (leads(track.role)) lead.push([clip.startMs, clipEnd(clip)]);
        else {
          const free = track.clips.find((c) => c.startMs >= clipEnd(clip))?.startMs;
          const durationMs = Math.max(1, Math.round(clip.durationMs / factor));
          draft.do({
            type: "clip.update",
            clipId: clip.id,
            patch: {
              speed,
              durationMs: Math.min(durationMs, (free ?? Number.POSITIVE_INFINITY) - clip.startMs),
            },
          });
        }
      }
    }
    if (lead.length) {
      const target = (clip: Clip) => ids.has(clip.id) && isSourced(clip) && clip.speed !== speed;
      draft.do(...retime(draft.doc, mergeRanges(lead), factor, target));
    }
  }
}

function trimClips(
  draft: Draft,
  picked: ReturnType<EditSession["pick"]>,
  input: { trim_start?: number; trim_end?: number; duration?: number },
) {
  if ((input.trim_start ?? input.trim_end ?? input.duration) === undefined) return;
  // Latest first, so closing a gap does not move the clips still to be trimmed.
  const latestFirst = [...picked].sort((a, b) => b.clip.startMs - a.clip.startMs);
  for (const { clip, track } of latestFirst) {
    const ripple = leads(track.role) ? "all" : "none";
    const now = () => draft.doc.tracks.flatMap((t) => t.clips).find((c) => c.id === clip.id);
    if (input.duration !== undefined || input.trim_end) {
      const at = now()!;
      const toMs =
        input.duration === undefined
          ? clipEnd(at) - Math.round(input.trim_end! * 1000)
          : at.startMs + Math.round(input.duration * 1000);
      draft.do({ type: "clip.trim", clipId: clip.id, edge: "end", toMs, ripple });
    }
    if (input.trim_start) {
      const toMs = now()!.startMs + Math.round(input.trim_start * 1000);
      if (toMs >= 0 || ripple === "none") {
        const edge = "start" as const;
        draft.do({ type: "clip.trim", clipId: clip.id, edge, toMs: Math.max(0, toMs), ripple });
      } else {
        throw new AppError(
          422,
          "at_start",
          "This clip is at the very start. To bring back its beginning, add the file again from an earlier point.",
        );
      }
    }
  }
}

export const arrange = defineTool({
  name: "arrange",
  title: "Rearranging",
  description:
    'Put things in another order or place. move: clips, or a stretch of time given by from and to, starts at "to_time" ("start with this" is to_time 0); on the main track its captions and overlays go with it and the rest closes up. order: play main clips in exactly this order. split: cut in two at "at". delete: remove clips. duplicate: copy right after. detach_audio: put a video\'s sound on its own track.',
  input: z.object({
    action: z.enum(["move", "order", "split", "delete", "duplicate", "detach_audio"]),
    clips: Clips.optional(),
    from: Time.optional(),
    to: Time.optional(),
    to_time: Time.optional(),
    to_track: z.string().optional(),
    at: z.array(Time).max(200).optional(),
    close_gap: z
      .boolean()
      .optional()
      .describe("With delete. Normally true on the main track and false elsewhere"),
  }),
  does: "edit",
  async run(session, input) {
    const draft = new Draft(session.doc);
    const picked = input.clips ? session.pick(input.clips) : [];
    const names = listed(
      session,
      picked.map((p) => p.clip),
    );
    const need = <T>(value: T | undefined, what: string): T => {
      if (value === undefined) throw new AppError(422, "missing", `Give ${what}.`);
      return value;
    };
    const finish = async (label: string, what: string) => ({
      text: `${what} ${await session.edit(label, draft.ops)}`,
    });

    switch (input.action) {
      case "split": {
        const times = need(input.at, "at").map((t) => session.at(t));
        const only = new Set(picked.map((p) => p.clip.id));
        for (const atMs of times.sort((a, b) => b - a)) {
          const { tracks } = draft.doc;
          const main = new Set(
            tracks.filter((t) => t.role === "main").flatMap((t) => t.clips.map((c) => c.id)),
          );
          draft.splitAt(atMs, (c) => (only.size ? only : main).has(c.id));
        }
        if (!draft.ops.length) {
          return { text: "There is no clip to split at that time, or it is already split there." };
        }
        return finish("Split", `Split at ${times.map(sec).join(", ")}s.`);
      }
      case "delete": {
        need(input.clips, "clips");
        let also = "";
        for (const close of [true, false]) {
          const chosen = picked
            .filter(({ track }) => (input.close_gap ?? leads(track.role)) === close)
            .map((p) => p.clip);
          if (!chosen.length) continue;
          const spans = chosen.map((c): Range => [c.startMs, clipEnd(c)]);
          if (close) also = sideEffects(session, spans, chosen);
          const clipIds = chosen.map((c) => c.id);
          draft.do({ type: "clip.remove", clipIds, ripple: close ? "all" : "none" });
        }
        return finish(`Delete ${names}`, `Deleted ${names}.${also}`);
      }
      case "duplicate": {
        need(input.clips, "clips");
        for (const { clip } of picked) {
          draft.do({ type: "clip.duplicate", clipId: clip.id, newClipId: newId("clip") });
        }
        return finish(`Duplicate ${names}`, `Duplicated ${names}.`);
      }
      case "detach_audio": {
        need(input.clips, "clips");
        for (const { clip } of picked) {
          const track = draft.trackFor("voice", clip.startMs, clip.durationMs);
          draft.do({
            type: "clip.detachAudio",
            clipId: clip.id,
            newClipId: newId("clip"),
            trackId: track.id,
          });
        }
        return finish("Detach sound", `The sound of ${names} is now its own clip.`);
      }
      case "order": {
        need(input.clips, "clips, in the new order");
        const main = session.doc.tracks.find((t) => t.role === "main")!;
        const wanted = picked.filter((p) => p.track.id === main.id).map((p) => p.clip);
        const rest = main.clips.filter((c) => !wanted.some((w) => w.id === c.id));
        const sections = [...wanted, ...rest].map((c): Range => {
          const next = main.clips[main.clips.indexOf(c) + 1];
          return [c.startMs, next?.startMs ?? Math.max(clipEnd(c), session.durationMs)];
        });
        const start = main.clips[0]?.startMs ?? 0;
        draft.rearrange(start > 0 ? [[0, start], ...sections] : sections);
        return finish(
          "Reorder clips",
          `Order is now ${wanted.map((c) => session.clips.of(c.id)).join(", ")}${rest.length ? ", then the rest" : ""}.`,
        );
      }
      case "move": {
        const to = session.at(need(input.to_time, "to_time"));
        if (input.from !== undefined || input.to !== undefined) {
          const range: Range = [session.at(input.from ?? 0), session.at(input.to ?? "end")];
          if (range[1] <= range[0]) throw new AppError(422, "bad_range", "from must be before to.");
          draft.moveSections([range], to);
          return finish(`Move ${span(...range)}`, `Moved ${span(...range)} to ${sec(to)}s.`);
        }
        need(input.clips, "clips, or from and to");
        const target = input.to_track ? session.track(input.to_track) : undefined;
        const onMain = picked.every((p) => p.track.role === "main") && !target;
        if (onMain) {
          draft.moveSections(
            picked.map(({ clip }) => [clip.startMs, clipEnd(clip)]),
            to,
          );
        } else {
          const origin = Math.min(...picked.map((p) => p.clip.startMs));
          draft.do({
            type: "clip.move",
            moves: picked.map(({ clip, track }) => ({
              clipId: clip.id,
              trackId: (target ?? track).id,
              startMs: to + clip.startMs - origin,
            })),
          });
        }
        return finish(`Move ${names}`, `Moved ${names} to ${sec(to)}s.`);
      }
    }
  },
});

export const transitions = defineTool({
  name: "transitions",
  title: "Adding transitions",
  description:
    'Set how clips begin: the transition plays over the start of each named clip, coming from the clip before it. "track:main" sets every cut. iris, dots, and ink open the next clip through a growing shape: good for one big change of scene, not for every cut. type none removes it.',
  input: z.object({
    clips: Clips,
    type: TransitionType.or(z.literal("none")),
    seconds: z.number().min(0.05).max(5).default(0.5),
  }),
  does: "edit",
  async run(session, { clips, type, seconds }) {
    const draft = new Draft(session.doc);
    let set = 0;
    for (const { clip, track } of session.pick(clips)) {
      if (clip.type === "caption" || !isVisual(clip)) continue;
      const before = track.clips.some((c) => clipEnd(c) === clip.startMs);
      // The first clip has nothing to come from, but it can still fade up from black or white.
      if (type !== "none" && !before && !type.startsWith("fade")) continue;
      const durationMs = Math.min(Math.round(seconds * 1000), Math.floor(clip.durationMs / 2));
      if (type !== "none" && durationMs < 50) continue;
      draft.do({
        type: "clip.update",
        clipId: clip.id,
        patch: { transitionIn: type === "none" ? null : { type, durationMs } },
      });
      set++;
    }
    if (!set) {
      return {
        text: "No transition was set: none of these clips follows straight after another one. Split a clip or name a later one.",
      };
    }
    const change = await session.edit(
      type === "none" ? "Remove transitions" : `Add ${type} transitions`,
      draft.ops,
    );
    const what = type === "none" ? "Removed the transition from" : `Set ${type} (${seconds}s) on`;
    return { text: `${what} ${set} clip${set > 1 ? "s" : ""}. ${change}` };
  },
});
