import { Check, ChevronDown } from "lucide-react";
import { Select as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { cx, field, floating } from "./cx.ts";

export interface Option<T extends string = string> {
  value: T;
  label: string;
  /** A second, quieter line. */
  hint?: ReactNode;
  disabled?: boolean;
}

interface Props<T extends string> {
  /** null shows `placeholder`, such as "Mixed". */
  value: T | null;
  onChange(value: NoInfer<T>): void;
  options: readonly Option<T>[];
  label: string;
  placeholder?: string;
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Select<T extends string>(props: Props<T>) {
  const { value, onChange, options, label, placeholder, size = "md", disabled, id } = props;
  return (
    <Radix.Root value={value ?? ""} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
      <Radix.Trigger
        id={id}
        aria-label={label}
        className={cx(
          "flex min-w-0 select-none items-center justify-between gap-1.5 text-left [&>span]:truncate",
          field,
          "data-placeholder:text-text-3",
          size === "sm" && "h-6 px-2 text-sm max-md:h-11",
          size === "md" && "h-7 px-2 max-md:h-11",
          size === "lg" && "h-9 px-3 max-md:h-11",
          props.className,
        )}
      >
        <Radix.Value placeholder={placeholder} />
        <ChevronDown aria-hidden className="size-3 shrink-0 text-text-3" />
      </Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className={cx(
            floating,
            "bg-bg-2 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) max-w-80 overflow-hidden",
          )}
        >
          <Radix.Viewport className="p-1">
            {options.map((option) => (
              <Radix.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className="flex select-none items-center gap-2 rounded-clip py-1 pr-2 pl-1.5 max-md:min-h-11 outline-none data-highlighted:bg-bg-3 data-disabled:opacity-45"
              >
                <span className="size-3.5 shrink-0">
                  <Radix.ItemIndicator>
                    <Check aria-hidden className="size-3.5" />
                  </Radix.ItemIndicator>
                </span>
                <span className="min-w-0">
                  <Radix.ItemText>{option.label}</Radix.ItemText>
                  {option.hint && <span className="block text-sm text-text-2">{option.hint}</span>}
                </span>
              </Radix.Item>
            ))}
          </Radix.Viewport>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
