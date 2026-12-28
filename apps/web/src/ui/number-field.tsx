import { type PointerEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cx, field } from "./cx.ts";
import { readNumber, readSeconds } from "./number-text.ts";

interface Props {
  /** null shows "Mixed", for several things with different values. Then only typing sets it. */
  value: number | null;
  /** Once per edit: after typing, a key press, or a drag. Save here. */
  onChange(value: number): void;
  /** Every step of a drag; null when the drag is cancelled. Show it, do not save it. */
  onDrag?(value: number | null): void;
  /** Read by screen readers. */
  label: string;
  /** Short text inside the field, such as "X". */
  prefix?: string;
  /** Such as "%" or "px". With "s", a time such as 12:30 can be typed too. */
  unit?: string;
  min?: number;
  max?: number;
  /** One arrow press or a few pixels of drag. With Shift, ten times as much. */
  step?: number;
  /** Ctrl or Cmd + click goes back to this. */
  reset?: number;
  disabled?: boolean;
  id?: string;
  className?: string;
}

const PIXELS_PER_STEP = 3;

/** Type a number, press the arrow keys, or drag sideways to change it. */
export function NumberField(props: Props) {
  const { value, onChange, onDrag, label, prefix, unit, step = 1, reset, disabled } = props;
  const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = props;
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const drag = useRef<{ x: number; from: number; now: number; moved: boolean } | null>(null);

  const decimals = Math.max(0, (String(step).split(".")[1] ?? "").length);
  const tidy = (n: number) => Number(Math.min(max, Math.max(min, n)).toFixed(decimals));
  const shown = dragged ?? value;
  const readTyped = unit === "s" ? readSeconds : readNumber;
  const save = (next: number) => {
    if (next !== value) onChange(next);
  };

  const finish = () => {
    if (typed === null) return;
    const next = readTyped(typed, value ?? 0);
    setTyped(null);
    if (next !== null) save(tidy(next));
  };

  const onPointerDown = (event: PointerEvent) => {
    if (disabled || event.button !== 0 || document.activeElement === input.current) return;
    event.preventDefault();
    if ((event.metaKey || event.ctrlKey) && reset !== undefined) return save(reset);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, from: value ?? 0, now: value ?? 0, moved: false };
  };
  const onPointerMove = (event: PointerEvent) => {
    const start = drag.current;
    if (!start || value === null) return;
    const distance = event.clientX - start.x;
    if (!start.moved && Math.abs(distance) < PIXELS_PER_STEP) return;
    start.moved = true;
    const steps = Math.round(distance / PIXELS_PER_STEP) * (event.shiftKey ? 10 : 1);
    start.now = tidy(start.from + steps * step);
    setDragged(start.now);
    onDrag?.(start.now);
  };
  const endDrag = (keep: boolean) => {
    const start = drag.current;
    drag.current = null;
    setDragged(null);
    if (!start) return;
    if (!start.moved) {
      if (keep) input.current?.select();
      return;
    }
    if (keep && start.now !== start.from) onChange(start.now);
    else onDrag?.(null);
  };

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => endDrag(true)}
      onPointerCancel={() => endDrag(false)}
      className={cx(
        "flex h-6 min-w-0 touch-pan-y touch:h-11 items-center gap-1 px-1.75 text-sm focus-within:outline-2 focus-within:outline-focus",
        field,
        disabled ? "opacity-45" : value !== null && "cursor-ew-resize focus-within:cursor-text",
        props.className,
      )}
    >
      {prefix && <span className="select-none text-text-3">{prefix}</span>}
      <input
        ref={input}
        id={props.id}
        role="spinbutton"
        aria-label={label}
        aria-valuenow={shown ?? undefined}
        aria-valuemin={props.min}
        aria-valuemax={props.max}
        aria-valuetext={shown === null ? "Mixed" : `${shown}${unit ?? ""}`}
        inputMode="decimal"
        autoComplete="off"
        disabled={disabled}
        placeholder={shown === null ? "Mixed" : undefined}
        value={typed ?? (shown === null ? "" : String(tidy(shown)))}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            finish();
            input.current?.select();
          } else if (event.key === "Escape") {
            // At once, so that losing the focus finds nothing to save.
            flushSync(() => setTyped(null));
            input.current?.blur();
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const from = (typed === null ? null : readTyped(typed, value ?? 0)) ?? value;
            if (from === null) return;
            const by = step * (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
            setTyped(null);
            save(tidy(from + by));
          }
        }}
        className="h-full w-full min-w-0 cursor-[inherit] bg-transparent outline-none placeholder:text-text-3"
      />
      {unit && <span className="select-none whitespace-nowrap text-text-3">{unit}</span>}
    </div>
  );
}
