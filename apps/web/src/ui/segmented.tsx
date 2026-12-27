import { ToggleGroup as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { Tooltip } from "./tooltip.tsx";

interface Props<T extends string> {
  /** null when the chosen things differ. */
  value: T | null;
  onChange(value: NoInfer<T>): void;
  /** With an `icon`, the label becomes a tooltip. */
  options: readonly { value: T; label: string; icon?: ReactNode; disabled?: boolean }[];
  label: string;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
}

/** One of a few choices, all visible. For more than five, use `Select`. */
export function Segmented<T extends string>(props: Props<T>) {
  const { value, onChange, options, label, size = "sm", disabled, className } = props;
  return (
    <Radix.Root
      type="single"
      value={value ?? ""}
      onValueChange={(next) => next && onChange(next as T)}
      aria-label={label}
      disabled={disabled}
      className={cx(
        "flex rounded-control bg-bg-2 p-0.5",
        size === "sm" ? "h-6 text-sm" : "h-7",
        "max-md:h-12",
        className,
      )}
    >
      {options.map((option) => {
        const item = (
          <Radix.Item
            key={option.value}
            value={option.value}
            aria-label={option.label}
            disabled={option.disabled}
            className="flex flex-1 max-md:min-w-11 select-none items-center justify-center whitespace-nowrap rounded-clip px-2 text-text-2 hover:text-text-1 disabled:opacity-45 aria-checked:bg-bg-3 aria-checked:text-text-1 [&_svg]:size-3.5"
          >
            {option.icon ?? option.label}
          </Radix.Item>
        );
        return option.icon ? (
          <Tooltip key={option.value} label={option.label}>
            {item}
          </Tooltip>
        ) : (
          item
        );
      })}
    </Radix.Root>
  );
}
