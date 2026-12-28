import type { ProjectDoc } from "@picassio/core";
import { ChoiceRow, Row } from "../dock/fields.tsx";
import { Segmented } from "../ui/segmented.tsx";
import {
  type Choice,
  FORMATS,
  hasQuality,
  isMoving,
  isSound,
  PLACES,
  pixels,
  placeOf,
  type Quality,
  RATES,
  sizeOf,
  sizesFor,
} from "./settings.ts";

const QUALITIES: { value: Quality; label: string }[] = [
  { value: "small", label: "Small file" },
  { value: "standard", label: "Standard" },
  { value: "high", label: "High" },
];
const OWN = "own";
const Hint = ({ children }: { children: string }) => (
  <p className="-mt-1 pl-21 text-sm text-text-3">{children}</p>
);

interface Props {
  choice: Choice;
  canvas: ProjectDoc["canvas"];
  formats?: typeof FORMATS;
  onChange(some: Partial<Choice>): void;
}
/** Where the video goes, or its own format, size, frame rate, and quality. */
export function SettingRows({ choice, canvas, formats = FORMATS, onChange }: Props) {
  const { format, quality, fps = canvas.fps } = choice;
  const place = placeOf(choice);
  return (
    <>
      <ChoiceRow
        label="For"
        value={place?.value ?? OWN}
        options={[
          ...PLACES.map((p) => [p.value, p.label] as const),
          ...(place ? [] : [[OWN, "Your own settings"] as const]),
        ]}
        onSave={(value) => {
          const next = PLACES.find((p) => p.value === value);
          if (next) onChange({ fps: undefined, ...next.choice });
        }}
      />
      {place && <Hint>{place.hint}</Hint>}
      <ChoiceRow
        label="Format"
        value={format}
        options={formats.map((f) => [f.value, f.label] as const)}
        onSave={(format) => onChange({ format })}
      />
      {!place && <Hint>{FORMATS.find((f) => f.value === format)!.hint}</Hint>}
      {!isSound(format) && (
        <ChoiceRow
          label="Size"
          value={String(sizeOf(choice, canvas))}
          options={sizesFor(format, canvas).map((s) => {
            const { width, height } = pixels(canvas, s);
            return [String(s), `${width} x ${height}`] as const;
          })}
          onSave={(resolution) => onChange({ resolution: Number(resolution) })}
        />
      )}
      {isMoving(format) && format !== "gif" && (
        <ChoiceRow
          label="Frame rate"
          value={String(fps)}
          options={RATES.map((rate) => [String(rate), `${rate} fps`] as const)}
          onSave={(rate) => onChange({ fps: Number(rate) as (typeof RATES)[number] })}
        />
      )}
      {hasQuality(format) && (
        <Row label="Quality">
          <Segmented
            label="Quality"
            className="w-full"
            value={quality ?? "standard"}
            onChange={(quality) => onChange({ quality })}
            options={QUALITIES}
          />
        </Row>
      )}
    </>
  );
}
