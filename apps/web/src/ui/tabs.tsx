import { Tabs as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { Boundary } from "./boundary.tsx";
import { cx } from "./cx.ts";
import { useActions } from "./shortcuts.ts";

interface Props<T extends string> {
  value: T;
  onChange(value: NoInfer<T>): void;
  tabs: readonly {
    value: NoInfer<T>;
    label: string;
    content: ReactNode;
    /** Goes on out of sight, for content that would lose something by closing. */
    keep?: boolean;
  }[];
  /** Names the group for screen readers. */
  label: string;
  className?: string;
  /** Lets Ctrl+K open each tab. Runs after one was opened that way. */
  onFound?(): void;
}

/** Fills its parent. Each tab's content scrolls by itself, and a fault in it leaves the tabs. */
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
      <Radix.List
        aria-label={label}
        className="flex h-9 shrink-0 overflow-x-auto px-2.5 touch:h-11"
      >
        {tabs.map((tab) => (
          <Radix.Trigger
            key={tab.value}
            value={tab.value}
            className="relative shrink-0 select-none px-1.5 font-medium touch:min-w-11 text-text-2 -outline-offset-2 hover:text-text-1 data-[state=active]:text-text-1 data-[state=active]:after:absolute data-[state=active]:after:inset-x-1.5 data-[state=active]:after:bottom-1 data-[state=active]:after:h-0.5 data-[state=active]:after:bg-text-1"
          >
            {tab.label}
          </Radix.Trigger>
        ))}
      </Radix.List>
      {tabs.map((tab) => (
        <Radix.Content
          key={tab.value}
          value={tab.value}
          {...(tab.keep && { forceMount: true })}
          className="min-h-0 flex-1 overflow-y-auto -outline-offset-2 data-[state=inactive]:hidden"
        >
          <Boundary>{tab.content}</Boundary>
        </Radix.Content>
      ))}
    </Radix.Root>
  );
}
