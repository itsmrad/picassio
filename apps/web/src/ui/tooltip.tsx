import { Tooltip as Radix } from "radix-ui";
import type { ReactNode } from "react";
import { showShortcut } from "./shortcuts.ts";

interface Props {
  label: string;
  shortcut?: string;
  side?: "top" | "right" | "bottom" | "left";
  /** One element that can hold a ref. */
  children: ReactNode;
}

/** Needs `<TooltipProvider>` above it, which the app has. */
export function Tooltip({ label, shortcut, side = "bottom", children }: Props) {
  return (
    <Radix.Root>
      <Radix.Trigger asChild>{children}</Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          // It only fades in. Closed while it did, it would wait for an end that never comes, and stay.
          className="z-60 flex max-w-64 animate-appear data-[state=closed]:animate-none gap-2 rounded-control bg-text-1 px-2 py-1 text-bg-1 text-sm shadow-float"
        >
          {label}
          {shortcut && <kbd className="font-sans opacity-65">{showShortcut(shortcut)}</kbd>}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

export const TooltipProvider = ({ children }: { children: ReactNode }) => (
  <Radix.Provider delayDuration={400} skipDelayDuration={200}>
    {children}
  </Radix.Provider>
);
