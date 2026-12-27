import type { Clip, OpInput } from "@picassio/core";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { ColorField } from "../ui/color-field.tsx";
import { NumberField } from "../ui/number-field.tsx";
import { Select } from "../ui/select.tsx";
import { Slider } from "../ui/slider.tsx";

/** A partial clip, merged into the clip by `clip.update`. */
export type Patch = Record<string, unknown>;

/** Shows and saves one change to several clips at once. */
export function useClipEdit<C extends Clip>(clips: C[]) {
  const editor = useEditorStore();
  const ops = (patch: (clip: C) => Patch): OpInput[] =>
    clips.map((clip) => ({ type: "clip.update", clipId: clip.id, patch: patch(clip) }));
  return {
    /** For every step of a drag. null puts the saved picture back. */
    show: (patch: ((clip: C) => Patch) | null) => editor.getState().preview(patch && ops(patch)),
    save: (label: string, patch: (clip: C) => Patch) => editor.getState().commit(label, ops(patch)),
  };
}

/** The value all items share, or null when they differ. */
export function shared<T, V>(items: T[], get: (item: T) => V): V | null {
  const first = get(items[0]!);
  return items.every((item) => get(item) === first) ? first : null;
}

/** Equal values. The database does not keep the order of fields. */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return a === b;
  const [left, right] = [Object.entries(a), b as Record<string, unknown>];
  return (
    left.length === Object.keys(right).length &&
    left.every(([key, value]) => same(value, right[key]))
  );
}

/** A titled group. `folds` keeps it closed until opened; the choice is remembered. */
export function Section({
  title,
  folds = false,
  onReset,
  children,
}: {
  title: string;
  folds?: boolean;
  /** Given only when something differs from the default. */
  onReset?: (() => void) | false;
  children: ReactNode;
}) {
  const key = `picassio.section.${title}`;
  const [open, setOpen] = useState(() => !folds || localStorage.getItem(key) === "open");
  const toggle = () => {
    localStorage.setItem(key, open ? "closed" : "open");
    setOpen(!open);
  };
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="border-line border-t px-4 py-2.5" aria-label={title}>
      <div className="flex h-6 items-center justify-between">
        <h3 className="font-semibold text-sm">
          {folds ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={toggle}
              className="-ml-1 flex h-6 items-center gap-1 rounded-control pr-1"
            >
              <Chevron className="size-3.5 text-text-3" /> {title}
            </button>
          ) : (
            title
          )}
        </h3>
        {onReset && (
          <Button size="sm" look="quiet" onClick={onReset}>
            Reset
          </Button>
        )}
      </div>
      {open && <div className="mt-1.5 flex flex-col gap-1.5">{children}</div>}
    </section>
  );
}

export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid min-h-6 grid-cols-[76px_1fr] items-center gap-2">
    <span className="truncate text-sm text-text-2" title={label}>
      {label}
    </span>
    <div className="flex min-w-0 items-center gap-2">{children}</div>
  </div>
);

interface Range {
  /** In the unit people see. null shows "Mixed". */
  value: number | null;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  /** What Ctrl or Cmd + click on the number goes back to. */
  reset?: number;
  /** Every step of a drag, or null when it is cancelled. */
  onShow: (value: number | null) => void;
  onSave: (value: number) => void;
}

/** A slider with its number. The slider may cover less than the number accepts. */
export function SliderRow({
  label,
  slideTo,
  rest = 0,
  after,
  ...range
}: Range & {
  label: string;
  slideTo?: [number, number];
  /** Where the slider stands when the values differ. */
  rest?: number;
  after?: ReactNode;
}) {
  const { value, min, max, step = 1, unit, reset, onShow, onSave } = range;
  const [low, high] = slideTo ?? [min, max];
  return (
    <Row label={label}>
      <div className="min-w-0 flex-1">
        <Slider
          label={label}
          value={Math.min(high, Math.max(low, value ?? rest))}
          min={low}
          max={high}
          step={step}
          valueText={value === null ? "Mixed" : `${value}${unit ?? ""}`}
          onDrag={onShow}
          onChange={onSave}
        />
      </div>
      <div className="w-16 shrink-0">
        <NumberField
          label={`${label}, exact`}
          value={value}
          min={min}
          max={max}
          step={step}
          unit={unit}
          reset={reset}
          onDrag={onShow}
          onChange={onSave}
        />
      </div>
      {after}
    </Row>
  );
}

export const NumberCell = ({
  label,
  prefix,
  ...range
}: Range & { label: string; prefix?: string }) => (
  <div className="min-w-0 flex-1">
    <NumberField
      label={label}
      prefix={prefix}
      value={range.value}
      min={range.min}
      max={range.max}
      step={range.step}
      unit={range.unit}
      reset={range.reset}
      onDrag={range.onShow}
      onChange={range.onSave}
    />
  </div>
);

export function ChoiceRow<V extends string>({
  label,
  value,
  options,
  onSave,
}: {
  label: string;
  value: V | null;
  options: readonly (readonly [V, string])[];
  onSave: (value: V) => void;
}) {
  return (
    <Row label={label}>
      <Select
        label={label}
        size="sm"
        className="w-full"
        value={value}
        placeholder="Mixed"
        onChange={onSave}
        options={options.map(([value, label]) => ({ value, label }))}
      />
    </Row>
  );
}

export const ColorRow = ({
  label,
  value,
  onShow,
  onSave,
}: {
  label: string;
  value: string | null;
  onShow: (value: string) => void;
  onSave: (value: string) => void;
}) => (
  <Row label={label}>
    <ColorField label={label} className="w-full" value={value} onDrag={onShow} onChange={onSave} />
  </Row>
);

export const Toggle = ({
  label,
  value,
  onSave,
}: {
  label: string;
  value: boolean | null;
  onSave: (value: boolean) => void;
}) => <Checkbox label={label} checked={value ?? "mixed"} onChange={onSave} className="text-sm" />;
