import { Check, Minus } from "lucide-react";
import { Checkbox as Radix } from "radix-ui";
import { type ReactNode, useId } from "react";
import { cx } from "./cx.ts";

interface Props {
  /** "mixed" when only some of the chosen things have it. */
  checked: boolean | "mixed";
  onChange(checked: boolean): void;
  label: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function Checkbox({ checked, onChange, label, disabled, className }: Props) {
  const id = useId();
  return (
    // The whole row is the label, so a tap anywhere on it counts. On a phone it is as large as a fingertip.
    <label
      htmlFor={id}
      className={cx(
        "flex min-h-6 items-center gap-2 max-md:min-h-11 max-md:min-w-11",
        disabled && "opacity-45",
        className,
      )}
    >
      <Radix.Root
        id={id}
        checked={checked === "mixed" ? "indeterminate" : checked}
        onCheckedChange={(next) => onChange(next === true)}
        disabled={disabled}
        className="grid size-4 shrink-0 place-items-center rounded-clip border border-line-control data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-on-primary"
      >
        <Radix.Indicator>
          {checked === "mixed" ? <Minus className="size-3" /> : <Check className="size-3" />}
        </Radix.Indicator>
      </Radix.Root>
      {label}
    </label>
  );
}
