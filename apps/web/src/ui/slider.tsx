import { Slider as Radix } from "radix-ui";
import { useRef, useState } from "react";
import { cx } from "./cx.ts";

interface Props {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** Once, when the person lets go or presses a key. Save here. */
  onChange(value: number): void;
  /** Every step of a drag; null when it ends, before `onChange`. Show it, do not save it. */
  onDrag?(value: number | null): void;
  label: string;
  /** What a screen reader says, such as "80 percent". */
  valueText?: string;
  disabled?: boolean;
  className?: string;
}

export function Slider(props: Props) {
  const { value, min = 0, max = 100, step = 1, onChange, onDrag, label, disabled } = props;
  const [dragged, setDragged] = useState<number | null>(null);
  const dragging = useRef(false);
  // Not left to `onValueCommit`, which stays silent when the drag ends where it began.
  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    setDragged(null);
    onDrag?.(null);
  };
  return (
    <Radix.Root
      value={[dragged ?? value]}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onPointerDown={() => {
        dragging.current = !disabled;
      }}
      onValueChange={([next]) => {
        // A key press is not a drag: `onValueCommit` has already had its value.
        if (!dragging.current) return;
        setDragged(next!);
        onDrag?.(next!);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onValueCommit={([next]) => onChange(next!)}
      className={cx(
        "relative flex h-6 touch:h-11 w-full touch-pan-y select-none items-center data-disabled:opacity-45",
        props.className,
      )}
    >
      <Radix.Track className="relative h-0.5 w-full bg-line-control">
        <Radix.Range className="absolute h-full bg-text-1" />
      </Radix.Track>
      <Radix.Thumb
        aria-label={label}
        aria-valuetext={props.valueText}
        className="block size-3 rounded-full bg-text-1"
      />
    </Radix.Root>
  );
}
