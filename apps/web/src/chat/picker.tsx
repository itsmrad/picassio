import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { menuSurface } from "../ui/menu-items.tsx";

export interface Option {
  value: string;
  label: string;
  note: string;
  /** Shown at the right, such as a price. */
  aside?: string;
  disabled?: boolean;
}

export const menuRow =
  "rounded-control px-2 py-1.5 outline-none data-[highlighted]:bg-bg-3 data-[disabled]:text-text-3";

/** A small menu for one choice, with a line on what each option means. */
export function Picker({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  options: Option[];
  onChange(value: string): void;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={`${label}: ${current?.label ?? "choose"}`}
        className="flex h-7 touch:h-11 min-w-0 max-w-44 items-center gap-1 rounded-control px-1.5 text-sm text-text-2 hover:bg-bg-3 hover:text-text-1"
      >
        <span className="truncate">{current?.label ?? label}</span>
        <ChevronDown size={12} className="flex-none" aria-hidden />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          side="top"
          sideOffset={4}
          collisionPadding={8}
          className={`${menuSurface} w-72`}
        >
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {options.map((o) => (
              <DropdownMenu.RadioItem
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className={`${menuRow} grid grid-cols-[16px_1fr] gap-2`}
              >
                <DropdownMenu.ItemIndicator className="col-start-1 row-start-1 mt-0.5">
                  <Check size={14} aria-hidden />
                </DropdownMenu.ItemIndicator>
                <span className="col-start-2 row-start-1">
                  <span className="flex justify-between gap-2">
                    <span className="min-w-0 break-words">{o.label}</span>
                    <span className="flex-none text-sm text-text-2">{o.aside}</span>
                  </span>
                  <span className="block text-sm text-text-2">{o.note}</span>
                </span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
