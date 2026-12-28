import { type OpInput, projectDurationMs } from "@picassio/core";
import { useEditor } from "../editor/store.ts";
import { clock } from "./clock.ts";
import {
  ChoiceRow,
  ColorRow,
  NumberCell,
  Row,
  Section,
  SliderRow,
  Toggle,
  useEdits,
} from "./fields.tsx";
import { UploadMedia } from "./upload-media.tsx";

const FORMATS = [
  ["1080x1920", "Vertical 9:16"],
  ["1920x1080", "Wide 16:9"],
  ["1080x1080", "Square 1:1"],
  ["1080x1350", "Portrait 4:5"],
  ["3840x2160", "Wide 4K"],
  ["2160x3840", "Vertical 4K"],
] as const;
const RATES = ["24", "25", "30", "50", "60"] as const;
type Settings = Omit<Extract<OpInput, { type: "project.update" }>, "type">;

/** Shown while nothing is selected. */
export function ProjectSettings() {
  const doc = useEditor((s) => s.doc);
  const name = useEditor((s) => s.name);
  const { canvas, audio } = doc;
  const { preview, commit } = useEdits();
  const op = (settings: Settings): OpInput[] => [{ type: "project.update", ...settings }];
  const field = <V,>(label: string, settings: (value: V) => Settings) => ({
    onShow: (value: V | null) => preview(value === null ? null : op(settings(value))),
    onSave: (value: V) => commit(label, op(settings(value))),
  });
  const size = `${canvas.width}x${canvas.height}`;
  const known = FORMATS.some(([value]) => value === size);
  const lengthMs = projectDurationMs(doc);
  const even = (n: number) => 2 * Math.round(n / 2);

  return (
    <div className="pb-4">
      <div className="px-4 pt-1.5 pb-2.5">
        <h2 className="truncate font-semibold leading-7 touch:leading-11">{name}</h2>
        {lengthMs > 0 ? (
          <p className="text-sm text-text-3">
            {clock(lengthMs)} long. Select a clip to change it.
          </p>
        ) : (
          <>
            <p className="mb-2 text-sm text-text-3">
              Nothing on the timeline yet. Upload media, then add it.
            </p>
            <UploadMedia />
          </>
        )}
      </div>
      <Section title="Picture">
        <ChoiceRow
          label="Format"
          value={known ? size : "custom"}
          options={known ? FORMATS : [...FORMATS, ["custom", "Custom size"]]}
          onSave={(value) => {
            if (value === "custom") return;
            const [width, height] = value.split("x").map(Number);
            commit("Change format", op({ canvas: { width, height } }));
          }}
        />
        <Row label="Size">
          <NumberCell
            label="Width"
            prefix="W"
            value={canvas.width}
            min={16}
            max={7680}
            step={2}
            {...field("Change size", (width: number) => ({ canvas: { width: even(width) } }))}
          />
          <NumberCell
            label="Height"
            prefix="H"
            value={canvas.height}
            min={16}
            max={7680}
            step={2}
            {...field("Change size", (height: number) => ({ canvas: { height: even(height) } }))}
          />
        </Row>
        <ChoiceRow
          label="Frame rate"
          value={String(canvas.fps) as (typeof RATES)[number]}
          options={RATES.map((rate) => [rate, `${rate} fps`] as const)}
          onSave={(rate) =>
            commit("Change frame rate", op({ canvas: { fps: Number(rate) as typeof canvas.fps } }))
          }
        />
        <ColorRow
          label="Background"
          value={canvas.background}
          {...field("Change background", (background: string) => ({ canvas: { background } }))}
        />
      </Section>
      <Section title="Sound">
        <SliderRow
          label="Volume"
          value={audio.masterGainDb}
          min={-60}
          max={24}
          slideTo={[-40, 12]}
          step={0.5}
          unit="dB"
          reset={0}
          {...field("Change volume", (masterGainDb: number) => ({ masterGainDb }))}
        />
        <Toggle
          label="Lower music while someone speaks"
          value={audio.ducking.enabled}
          onSave={(enabled) =>
            commit(
              enabled ? "Lower music under speech" : "Keep music level",
              op({ ducking: { enabled } }),
            )
          }
        />
        {audio.ducking.enabled && (
          <SliderRow
            label="Lower by"
            value={-audio.ducking.amountDb}
            min={0}
            max={40}
            step={1}
            unit="dB"
            reset={14}
            {...field("Change music level under speech", (by: number) => ({
              ducking: { amountDb: -by || 0 },
            }))}
          />
        )}
      </Section>
    </div>
  );
}
