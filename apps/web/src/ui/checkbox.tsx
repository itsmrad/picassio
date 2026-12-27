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
    <span className={cx("flex min-h-6 items-center gap-2 max-md:min-h-11", className)}>
      <Radix.Root
        id={id}
        checked={checked === "mixed" ? "indeterminate" : checked}
        onCheckedChange={(next) => onChange(next === true)}
        disabled={disabled}
        className="relative grid size-4 max-md:after:absolute max-md:after:-inset-4 shrink-0 place-items-center rounded-clip border border-line-control disabled:opacity-45 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-on-primary"
      >
        <Radix.Indicator>
          {checked === "mixed" ? <Minus className="size-3" /> : <Check className="size-3" />}
        </Radix.Indicator>
      </Radix.Root>
      <label
        htmlFor={id}
        className={cx("max-md:flex max-md:min-h-11 max-md:items-center", disabled && "opacity-45")}
      >
        {label}
      </label>
    </span>
  );
}
