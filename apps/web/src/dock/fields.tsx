import { type Clip, findClip, type OpInput } from "@picassio/core";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { ColorField } from "../ui/color-field.tsx";
import { NumberField } from "../ui/number-field.tsx";
import { Select } from "../ui/select.tsx";
import { Slider } from "../ui/slider.tsx";

/** A partial clip, merged into the clip by `clip.update`. */
export type Patch = Record<string, unknown>;

/**
 * The editor's `preview` and `commit`. What is shown but not saved is put back when the control goes
 * away, such as when someone else deletes the clip: an open preview hides every later change.
 */
export function useEdits() {
  const editor = useEditorStore();
  const showing = useRef(false);
  const preview = (ops: OpInput[] | null) => {
    showing.current = ops !== null;
    return editor.getState().preview(ops);
  };
  useEffect(
    () => () => {
      if (showing.current) editor.getState().preview(null);
    },
    [editor],
  );
  return {
    preview,
    commit: (label: string, ops: OpInput[]) => {
      showing.current = false;
      return editor.getState().commit(label, ops);
    },
    /** The project as it is saved, without anything shown by a drag. */
    saved: () => {
      preview(null);
      return editor.getState().doc;
    },
  };
}

/** Shows and saves one change to several clips at once. */
export function useClipEdit<C extends Clip>(clips: C[]) {
  const { preview, commit, saved } = useEdits();
  const ops = (among: C[], patch: (clip: C) => Patch): OpInput[] =>
    among.map((clip) => ({ type: "clip.update", clipId: clip.id, patch: patch(clip) }));
  return {
    /** For every step of a drag. null puts the saved picture back. */
    show: (patch: ((clip: C) => Patch) | null) => preview(patch && ops(clips, patch)),
    save: (label: string, patch: (clip: C) => Patch) => {
      const doc = saved();
      const left = clips.filter((clip) => findClip(doc, clip.id));
      return left.length > 0 && commit(label, ops(left, patch));
    },
  };
}

/**
 * Text being typed. `finish` saves it on leaving the field, and also when the field goes away first,
 * such as when another clip is chosen. It returns false to keep what was typed.
 */
export function useTyping(finish: (typed: string) => unknown) {
  const [typed, setTyped] = useState<string | null>(null);
  const latest = useRef({ typed, finish });
  latest.current = { typed, finish };
  const end = () => {
    const { typed, finish } = latest.current;
    if (typed === null) return;
    latest.current.typed = null;
    if (finish(typed) !== false) setTyped(null);
  };
  const leave = useRef(end);
  useEffect(() => leave.current, []);
  return { typed, setTyped, end };
}

const STEP_KEYS = /^(Arrow|Page|Home$|End$)/;
const REST_MS = 500;

/**
 * Key presses that follow each other become one edit: shown at once, saved after a short rest, on
 * leaving the control, or before another key, which may be the one for undo.
 */
function useKeySteps({ value, onShow, onSave }: Pick<Range, "value" | "onShow" | "onSave">) {
  const byKey = useRef(false);
  const [held, setHeld] = useState<number | null>(null);
  const waiting = useRef<{ from: number | null; to: number; timer: number } | null>(null);
  const latest = useRef({ onShow, onSave });
  latest.current = { onShow, onSave };
  const settle = useRef(() => {
    if (!waiting.current) return;
    const { from, to, timer } = waiting.current;
    clearTimeout(timer);
    waiting.current = null;
    setHeld(null);
    if (to === from) latest.current.onShow(null);
    else latest.current.onSave(to);
  }).current;
  useEffect(() => settle, [settle]);
  return {
    value: held ?? value,
    onSave: (to: number) => {
      const from = waiting.current ? waiting.current.from : value;
      clearTimeout(waiting.current?.timer);
      waiting.current = null;
      setHeld(null);
      if (!byKey.current) return onSave(to);
      setHeld(to);
      onShow(to);
      waiting.current = { from, to, timer: window.setTimeout(settle, REST_MS) };
    },
    events: {
      onKeyDownCapture: (event: KeyboardEvent) => {
        byKey.current = STEP_KEYS.test(event.key);
        if (!byKey.current && event.key !== "Shift") settle();
      },
      onPointerDownCapture: () => {
        settle();
        byKey.current = false;
      },
      onBlur: settle,
    },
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
      <div className="flex h-6 max-md:h-11 items-center justify-between">
        <h3 className="font-semibold text-sm">
          {folds ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={toggle}
              className="-ml-1 flex h-6 max-md:h-11 items-center gap-1 rounded-control pr-1"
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
    <span className="text-sm text-text-2 leading-4">{label}</span>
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
  disabled?: boolean;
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
  const { min, max, step = 1, unit, reset, disabled, onShow } = range;
  const { value, onSave, events } = useKeySteps(range);
  const [low, high] = slideTo ?? [min, max];
  return (
    <Row label={label}>
      <div className="min-w-0 flex-1" {...events}>
        <Slider
          label={label}
          value={Math.min(high, Math.max(low, value ?? rest))}
          min={low}
          max={high}
          step={step}
          valueText={value === null ? "Mixed" : `${value}${unit ?? ""}`}
          disabled={disabled}
          onDrag={onShow}
          onChange={onSave}
        />
      </div>
      <div className="w-16 shrink-0" {...events}>
        <NumberField
          label={`${label}, exact`}
          value={value}
          min={min}
          max={max}
          step={step}
          unit={unit}
          reset={reset}
          disabled={disabled}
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
}: Range & { label: string; prefix?: string }) => {
  const { value, onSave, events } = useKeySteps(range);
  return (
    <div className="min-w-0 flex-1" {...events}>
      <NumberField
        label={label}
        prefix={prefix}
        value={value}
        min={range.min}
        max={range.max}
        step={range.step}
        unit={range.unit}
        reset={range.reset}
        disabled={range.disabled}
        onDrag={range.onShow}
        onChange={onSave}
      />
    </div>
  );
};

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
