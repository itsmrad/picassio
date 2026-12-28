import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { Input } from "../ui/input.tsx";
import { menuSurface } from "../ui/menu-items.tsx";
import { createSearch } from "../ui/search.ts";

export interface Option {
  value: string;
  label: string;
  note: string;
  /** Shown at the right, such as a price. */
  aside?: string;
  /** Why it does not work now. Said in place of the note. */
  problem?: string;
  disabled?: boolean;
}

export const menuRow =
  "rounded-control px-2 py-1.5 outline-none data-[highlighted]:bg-bg-3 data-[disabled]:text-text-3";

/** More than this, and there is a field to find one by its name. */
const EASY_TO_READ = 15;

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
  const [typed, setTyped] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const search = useMemo(
    () => createSearch(options.map((o) => ({ ...o, also: o.value }))),
    [options],
  );
  const found = search(typed);

  /** The menu has keys of its own, which must not take what is meant for the field. */
  const onKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (!field.current || event.nativeEvent.isComposing) return;
    const first = event.currentTarget.querySelector<HTMLElement>(
      "[role=menuitemradio]:not([data-disabled])",
    );
    const { key, ctrlKey, metaKey, altKey } = event;
    if (event.target === field.current) {
      if (key === "Escape" || key === "Tab") return;
      event.stopPropagation();
      if (key === "ArrowDown") first?.focus();
      else if (key === "Enter") typed.trim() && first?.click();
      else return;
      event.preventDefault();
    } else if (key === "ArrowUp" && event.target === first) {
      event.preventDefault();
      event.stopPropagation();
      field.current.focus();
    } else if (key.length === 1 && key !== " " && !ctrlKey && !metaKey && !altKey) {
      event.stopPropagation();
      field.current.focus();
    }
  };

  return (
    <DropdownMenu.Root onOpenChange={() => setTyped("")}>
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
          onKeyDownCapture={onKeys}
        >
          {options.length > EASY_TO_READ && (
            <div className="sticky -top-1 z-10 -mx-1 -mt-1 bg-bg-2 p-1">
              <Input
                ref={field}
                autoFocus
                type="search"
                aria-label={`Find: ${label}`}
                placeholder="Find by name"
                autoComplete="off"
                spellCheck={false}
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  // The best match is the first.
                  e.target.closest("[role=menu]")?.scrollTo({ top: 0 });
                }}
              />
              <p role="status" className={found.length ? "sr-only" : "px-1 py-2 text-text-2"}>
                {found.length
                  ? typed.trim() && `${found.length} found`
                  : "Nothing has this name. Try another word."}
              </p>
            </div>
          )}
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {found.map((o) => (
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
                  <span className={`block text-sm ${o.problem ? "text-warn" : "text-text-2"}`}>
                    {o.problem ? `Not ready. ${o.problem}` : o.note}
                  </span>
                </span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
