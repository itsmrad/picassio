import { Lock, LockOpen, X } from "lucide-react";
import { clock } from "../chat/words.ts";
import { Button } from "../ui/button.tsx";
import { ColorField } from "../ui/color-field.tsx";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { NumberField } from "../ui/number-field.tsx";
import { Popover } from "../ui/popover.tsx";
import { Select } from "../ui/select.tsx";
import { Switch } from "../ui/switch.tsx";
import { toast } from "../ui/toast.tsx";
import { type FieldInfo, kindOf, nameOf, sureness, unitOf } from "./fields.ts";
import { MixBar } from "./samples.tsx";
import { type Analysis, type Example, type Style, usePresets } from "./server.ts";

interface Props {
  field: FieldInfo;
  style: Style;
  analyses: Map<string, Analysis>;
  onSet(value: unknown): void;
  /** Follow the videos again, or drop a value that no video shows. */
  onRelease(): void;
}

/** One value: what it is, how sure we are, the moments that show it, and a lock. */
export function FieldRow({ field, style, analyses, onSet, onRelease }: Props) {
  const { key, label } = field;
  const value = style.values[key];
  const locked = key in style.chosen;
  const measured = style.measured[key as keyof Style["measured"]];
  const { data: presets } = usePresets();
  const preset = presets?.find((p) => p.id === style.preset);
  // What it goes back to when the person's own value is dropped.
  const under = measured ? "follow the videos again" : preset && key in preset.values && "go back";
  const remove = () => {
    onRelease();
    toast(`${label} removed from this style`, {
      action: { label: "Undo", run: () => onSet(value) },
    });
  };
  return (
    <li className="grid min-h-9 grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_64px_104px_minmax(24px,auto)] items-center gap-3 py-1 max-md:grid-cols-[minmax(0,1fr)_fit-content(13rem)_auto]">
      <span className="text-text-2">{label}</span>
      <Value field={field} value={value} onSet={onSet} />
      <span
        className={cx(
          "text-sm max-md:order-1 max-md:empty:hidden",
          locked ? "text-text-1" : "text-text-2",
        )}
      >
        {locked ? "Yours" : measured && sureness(measured.confidence)}
      </span>
      <Evidence
        moments={measured?.evidence ?? []}
        examples={style.examples}
        analyses={analyses}
        label={label}
      />
      {locked && !under ? (
        <IconButton
          size="sm"
          className="max-md:justify-self-end"
          label={`Remove from this style: ${label}`}
          onClick={remove}
        >
          <X aria-hidden />
        </IconButton>
      ) : (
        <IconButton
          size="sm"
          className="max-md:justify-self-end"
          pressed={locked}
          label={
            locked
              ? `Unlock, and ${under}: ${label}`
              : `Keep this value when videos are added: ${label}`
          }
          onClick={() => (locked ? onRelease() : onSet(value))}
        >
          {locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
        </IconButton>
      )}
    </li>
  );
}

function Value({
  field,
  value,
  onSet,
}: {
  field: FieldInfo;
  value: unknown;
  onSet(value: unknown): void;
}) {
  const { label, accepts } = field;
  switch (kindOf(field)) {
    case "yes":
      return (
        <Switch
          label={label}
          hideLabel
          checked={!!value}
          onChange={onSet}
          className="justify-self-start"
        />
      );
    case "choice":
      return (
        <Select
          label={label}
          value={value as string}
          onChange={onSet}
          options={accepts.enum!.map((option) => ({ value: option, label: nameOf(option) }))}
        />
      );
    case "color": {
      const none = accepts.anyOf?.some((a) => a.type === "null");
      if (value === null) {
        return (
          <span className="flex items-center gap-2">
            None
            <Button size="sm" look="quiet" onClick={() => onSet("#000000")}>
              Add
            </Button>
          </span>
        );
      }
      return (
        <span className="flex items-center gap-2">
          <ColorField label={label} value={value as string} onChange={onSet} className="w-32" />
          {none && (
            <Button size="sm" look="quiet" onClick={() => onSet(null)}>
              Remove
            </Button>
          )}
        </span>
      );
    }
    case "number": {
      const { unit, scale, step } = unitOf(field);
      const { minimum, maximum } = accepts;
      return (
        <NumberField
          label={label}
          value={Number(value) / scale}
          unit={unit}
          step={step}
          {...(minimum !== undefined && { min: minimum / scale })}
          {...(maximum !== undefined && { max: maximum / scale })}
          // Without rounding, 0.29 comes back as 0.29000000000000004.
          onChange={(n) => onSet(Number((n * scale).toFixed(5)))}
          className="w-32"
        />
      );
    }
    case "text":
      return (
        <Input
          key={String(value)}
          aria-label={label}
          defaultValue={String(value)}
          maxLength={400}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          onBlur={(e) => e.target.value !== value && onSet(e.target.value)}
        />
      );
    default:
      return <ManyParts field={field} value={value} onSet={onSet} />;
  }
}

/** A value that is drawn. Without `onSet` it can only be looked at. */
export function ManyParts({
  field,
  value,
  onSet,
}: {
  field: FieldInfo;
  value: unknown;
  onSet?(value: unknown): void;
}) {
  if (field.key === "color.palette") {
    const colors = value as string[];
    return (
      <span className="flex h-6 overflow-hidden rounded-clip">
        {colors.map((color, i) =>
          onSet ? (
            <ColorSwatch
              key={`${i}-${color}`}
              color={color}
              onChange={(next) => onSet(colors.map((c, j) => (j === i ? next : c)))}
            />
          ) : (
            <span
              key={`${i}-${color}`}
              role="img"
              aria-label={`Colour ${color}`}
              title={color}
              className="flex-1"
              style={{ background: color }}
            />
          ),
        )}
      </span>
    );
  }
  if (Array.isArray(value)) {
    return (
      <span className="text-sm">
        {typeof value[0] === "number" ? <Curve values={value} /> : value.map(nameOf).join(", ")}
      </span>
    );
  }
  return <MixBar value={value} />;
}

const ColorSwatch = ({ color, onChange }: { color: string; onChange(color: string): void }) => (
  <Popover
    label="Change this colour"
    trigger={
      <button
        type="button"
        aria-label={`Colour ${color}`}
        title={color}
        className="h-full min-w-0 flex-1 focus-visible:-outline-offset-2"
        style={{ background: color }}
      />
    }
  >
    <ColorField label="Colour" value={color} onChange={onChange} />
  </Popover>
);

/** Tall means fast. */
const Curve = ({ values }: { values: number[] }) => {
  const fastest = Math.max(...values.map((v) => 1 / Math.max(0.1, v)));
  return (
    <span role="img" aria-label="Pace from start to end" className="flex h-6 items-end gap-px">
      {values.map((v, i) => (
        <span
          key={i}
          className="flex-1 bg-text-2"
          style={{ height: `${(100 / Math.max(0.1, v) / fastest).toFixed(0)}%` }}
        />
      ))}
    </span>
  );
};

/** Pictures of the moments a value was read from. */
function Evidence({
  moments,
  examples,
  analyses,
  label,
}: {
  moments: Array<{ exampleId?: string; atMs: number; note?: string }>;
  examples: Example[];
  analyses: Map<string, Analysis>;
  label: string;
}) {
  const pictures = moments.flatMap((moment) => {
    const id = moment.exampleId ?? "";
    const near = analyses
      .get(id)
      ?.thumbnails.reduce((a, b) =>
        Math.abs(b.atMs - moment.atMs) < Math.abs(a.atMs - moment.atMs) ? b : a,
      );
    const from = examples.find((e) => e.id === id)?.name ?? "a video";
    return near ? [{ ...moment, from, src: `data:image/jpeg;base64,${near.jpeg}` }] : [];
  });
  return (
    <span className="flex gap-1 max-md:hidden">
      {pictures.slice(0, 3).map(({ src, atMs, note, from }) => (
        <Popover
          key={`${from}-${atMs}`}
          label={`${label} at ${clock(atMs)}`}
          align="end"
          trigger={
            <button
              type="button"
              aria-label={`${label}: see ${clock(atMs)} in ${from}`}
              className="h-6 w-8 overflow-hidden rounded-clip bg-bg-3"
            >
              <img src={src} alt="" className="size-full object-cover" />
            </button>
          }
        >
          <img src={src} alt="" className="max-h-50 rounded-clip" />
          <p className="mt-1.5 max-w-50 text-sm text-text-2">
            {clock(atMs)} in {from}
            {note && <span className="block text-text-1">{note}</span>}
          </p>
        </Popover>
      ))}
    </span>
  );
}
