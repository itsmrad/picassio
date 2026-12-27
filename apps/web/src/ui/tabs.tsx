import { Tabs as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { useActions } from "./shortcuts.ts";

interface Props<T extends string> {
  value: T;
  onChange(value: NoInfer<T>): void;
  tabs: readonly { value: NoInfer<T>; label: string; content: ReactNode }[];
  /** Names the group for screen readers. */
  label: string;
  className?: string;
  /** Lets Ctrl+K open each tab. Runs after one was opened that way. */
  onFound?(): void;
}

/** Fills its parent. Each tab's content scrolls by itself. */
export function Tabs<T extends string>(props: Props<T>) {
  const { value, onChange, tabs, label, className, onFound } = props;
  useActions(
    tabs.map((tab) => ({
      label: `Open panel: ${tab.label}`,
      group: "Panels",
      run: () => {
        onChange(tab.value);
        onFound?.();
      },
    })),
    !!onFound,
  );
  return (
    <Radix.Root
      value={value}
      onValueChange={(v) => onChange(v as T)}
      className={cx("flex h-full min-h-0 flex-col", className)}
    >
      <Radix.List aria-label={label} className="flex h-9 shrink-0 gap-1 px-2">
        {tabs.map((tab) => (
          <Radix.Trigger
            key={tab.value}
            value={tab.value}
            className="relative select-none px-2 font-medium text-text-2 -outline-offset-2 hover:text-text-1 data-[state=active]:text-text-1 data-[state=active]:after:absolute data-[state=active]:after:inset-x-2 data-[state=active]:after:bottom-1 data-[state=active]:after:h-0.5 data-[state=active]:after:bg-text-1"
          >
            {tab.label}
          </Radix.Trigger>
        ))}
      </Radix.List>
      {tabs.map((tab) => (
        <Radix.Content
          key={tab.value}
          value={tab.value}
          className="min-h-0 flex-1 overflow-y-auto outline-none"
        >
          {tab.content}
        </Radix.Content>
      ))}
    </Radix.Root>
  );
}
