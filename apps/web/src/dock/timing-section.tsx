import { type Clip, isSourced, type OpInput, snapToFrame } from "@picassio/core";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { speedOps } from "./clip-edits.ts";
import { NumberCell, Row, Section, SliderRow, shared } from "./fields.tsx";

const DAY_S = 86_400;
const seconds = (ms: number | null) => (ms === null ? null : ms / 1000);

export function TimingSection({ clips }: { clips: Clip[] }) {
  const editor = useEditorStore();
  const canvas = useEditor((s) => s.doc.canvas);
  const { preview, commit } = editor.getState();
  const [only] = clips;
  const sourced = clips.filter(isSourced);
  const speed = sourced.length === clips.length ? shared(sourced, (c) => c.speed) : undefined;

  // Each clip keeps its own place, so a start or an end is for one clip.
  const timing = (ops: (ms: number, clip: Clip, trackId: string, main: boolean) => OpInput) => {
    const build = (value: number) => {
      const track = editor
        .getState()
        .doc.tracks.find((t) => t.clips.some((c) => c.id === only!.id))!;
      const ms = snapToFrame(value * 1000, canvas);
      return [ops(ms, only!, track.id, track.role === "main")];
    };
    return {
      onShow: (value: number | null) => preview(value === null ? null : build(value)),
      onSave: (value: number) => commit("Change timing", build(value)),
    };
  };
  const speedChange = (value: number) => {
    // A drag may already show another speed: start from what is saved.
    preview(null);
    const { doc } = editor.getState();
    const saved = doc.tracks
      .flatMap((t) => t.clips)
      .filter(isSourced)
      .filter((c) => sourced.some((s) => s.id === c.id));
    return speedOps(doc, saved, value / 100);
  };

  if (clips.length > 1 && speed === undefined) return null;
  return (
    <Section title="Timing">
      {clips.length === 1 && only && (
        <Row label="Start, length">
          <NumberCell
            label="Start"
            value={seconds(only.startMs)}
            min={0}
            max={DAY_S}
            step={0.05}
            unit="s"
            {...timing((startMs, clip, trackId) => ({
              type: "clip.move",
              moves: [{ clipId: clip.id, trackId, startMs }],
            }))}
          />
          <NumberCell
            label="Length"
            value={seconds(only.durationMs)}
            min={0.05}
            max={DAY_S}
            step={0.05}
            unit="s"
            {...timing((length, clip, _trackId, main) => ({
              type: "clip.trim",
              clipId: clip.id,
              edge: "end",
              toMs: clip.startMs + Math.max(1, length),
              ripple: main ? "track" : "none",
            }))}
          />
        </Row>
      )}
      {speed !== undefined && (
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
          onShow={(value) => preview(value === null ? null : speedChange(value))}
          onSave={(value) => commit("Change speed", speedChange(value))}
        />
      )}
    </Section>
  );
}
