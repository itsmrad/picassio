import { Switch as Radix } from "radix-ui";
import { type ReactNode, useId } from "react";
import { cx } from "./cx.ts";

interface Props {
  checked: boolean;
  onChange(checked: boolean): void;
  label: ReactNode;
  /** Keeps the label for screen readers only, when the row already shows it. */
  hideLabel?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Takes effect at once. In a form with a save button, use `Checkbox`. */
export function Switch({ checked, onChange, label, hideLabel, disabled, className }: Props) {
  const id = useId();
  return (
    <span
      className={cx(
        "inline-flex min-h-6 touch:min-h-11 items-center justify-between gap-2",
        className,
      )}
    >
      <label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </label>
      <Radix.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="relative h-4 w-7 touch:after:absolute touch:after:-inset-x-2 touch:after:-inset-y-3.5 shrink-0 rounded-full bg-line-control p-0.5 transition-colors duration-140 disabled:opacity-45 data-[state=checked]:bg-text-1"
      >
        <Radix.Thumb className="block size-3 rounded-full bg-bg-1 transition-transform duration-140 ease-out data-[state=checked]:translate-x-3" />
      </Radix.Root>
    </span>
  );
}
