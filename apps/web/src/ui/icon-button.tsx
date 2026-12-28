import type { ComponentProps, ReactNode } from "react";
import { cx } from "./cx.ts";
import { Tooltip } from "./tooltip.tsx";

export interface IconButtonProps extends Omit<ComponentProps<"button">, "aria-label"> {
  /** Shown as a tooltip and read by screen readers. */
  label: string;
  /** Such as "mod+z". Shown in the tooltip; register it with `useShortcut`. */
  shortcut?: string;
  /** For buttons that stay on, such as Snap. */
  pressed?: boolean;
  size?: "sm" | "md";
  /** Why it cannot be used now. Turns the button off and is shown as the tooltip. */
  off?: string;
  /** A 16px icon from lucide-react. */
  children: ReactNode;
}

export function IconButton({
  label,
  shortcut,
  pressed,
  size = "md",
  off,
  onClick,
  className,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip label={off ?? label} shortcut={off ? undefined : shortcut}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        // Not `disabled`, which would also turn off the tooltip.
        aria-disabled={off ? true : undefined}
        onClick={off ? undefined : onClick}
        className={cx(
          "grid shrink-0 place-items-center rounded-control text-text-2 transition-colors duration-80 disabled:pointer-events-none disabled:opacity-45 aria-pressed:bg-bg-3 aria-pressed:text-text-1 [&_svg]:stroke-[1.5]",
          size === "sm" ? "size-6 [&_svg]:size-3.5" : "size-7 [&_svg]:size-4",
          // Only the icon fades, so that the focus ring stays clear.
          off ? "cursor-default [&_svg]:opacity-45" : "hover:bg-bg-3 hover:text-text-1",
          "max-md:size-11",
          className,
        )}
        {...rest}
      />
    </Tooltip>
  );
}
