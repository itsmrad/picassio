import { type Clip, findClip, isSourced, type OpInput, snapToFrame } from "@picassio/core";
import { useEditor } from "../editor/store.ts";
import { lengthOps, speedOps, timingLimits } from "./clip-edits.ts";
import { NumberCell, Row, Section, SliderRow, shared, useEdits } from "./fields.tsx";

const SHORTEST_MS = 50;

export function TimingSection({ clips }: { clips: Clip[] }) {
  const [only] = clips;
  const sourced = clips.filter(isSourced);
  const speed = sourced.length === clips.length ? shared(sourced, (c) => c.speed) : undefined;
  if (clips.length > 1 && speed === undefined) return null;
  return (
    <Section title="Timing">
      {/* Each clip keeps its own place, so a start or an end is for one clip. */}
      {clips.length === 1 && only && <StartAndLength clip={only} />}
      {speed !== undefined && <Speed clips={clips} speed={speed} />}
    </Section>
  );
}

function StartAndLength({ clip }: { clip: Clip }) {
  const doc = useEditor((s) => s.doc);
  const { preview, commit, saved } = useEdits();
  const { firstStartMs, lastStartMs, longestMs } = timingLimits(doc, clip.id);

  const field = (value: number, min: number, max: number, ops: (ms: number) => OpInput[]) => {
    const build = (seconds: number) =>
      ops(Math.min(max, Math.max(min, snapToFrame(seconds * 1000, doc.canvas))));
    return {
      value: value / 1000,
      min: min / 1000,
      max: max / 1000,
      step: 0.05,
      unit: "s",
      disabled: min >= max,
      onShow: (seconds: number | null) => preview(seconds === null ? null : build(seconds)),
      onSave: (seconds: number) =>
        findClip(saved(), clip.id) && commit("Change timing", build(seconds)),
    };
  };
  return (
    <Row label="Start, length">
      <NumberCell
        label="Start"
        {...field(clip.startMs, firstStartMs, lastStartMs, (startMs) => {
          const track = doc.tracks.find((t) => t.clips.some((c) => c.id === clip.id))!;
          return [{ type: "clip.move", moves: [{ clipId: clip.id, trackId: track.id, startMs }] }];
        })}
      />
      <NumberCell
        label="Length"
        {...field(clip.durationMs, SHORTEST_MS, longestMs, (length) =>
          lengthOps(doc, clip.id, length),
        )}
      />
    </Row>
  );
}

function Speed({ clips, speed }: { clips: Clip[]; speed: number | null }) {
  const { preview, commit, saved } = useEdits();
  const ops = (percent: number) => {
    // A drag may already show another speed: start from what is saved.
    const now = saved()
      .tracks.flatMap((t) => t.clips)
      .filter(isSourced)
      .filter((c) => clips.some((clip) => clip.id === c.id));
    return speedOps(saved(), now, percent / 100);
  };
  return (
    <SliderRow
      label="Speed"
      value={speed === null ? null : Math.round(speed * 100)}
      rest={100}
      reset={100}
      min={10}
      max={1000}
      slideTo={[25, 400]}
      step={5}
      unit="%"
      onShow={(value) => preview(value === null ? null : ops(value))}
      onSave={(value) => commit("Change speed", ops(value))}
    />
  );
}
