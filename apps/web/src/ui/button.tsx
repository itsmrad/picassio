import type { ComponentProps } from "react";
import { cx } from "./cx.ts";
import { Spinner } from "./spinner.tsx";

const LOOKS = {
  /** One per screen. */
  primary: "bg-primary text-on-primary font-semibold hover:opacity-90",
  secondary: "bg-bg-3 text-text-1 font-medium hover:bg-bg-4",
  quiet: "text-text-2 font-medium hover:bg-bg-3 hover:text-text-1",
  danger: "bg-bg-3 text-danger font-semibold hover:bg-bg-4",
};
/** On a phone every button is as tall as a fingertip. */
const SIZES = {
  sm: "h-6 px-2 text-sm max-md:h-11",
  md: "h-7 px-3 text-md max-md:h-11",
  /** Pages used on a phone. */
  lg: "h-9 px-4 text-md max-md:h-11",
};

export interface ButtonProps extends ComponentProps<"button"> {
  look?: keyof typeof LOOKS;
  size?: keyof typeof SIZES;
  /** Shows a spinner and ignores clicks, for work that has started. */
  busy?: boolean;
}

export function Button({
  look = "secondary",
  size = "md",
  busy,
  disabled,
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      // Not `disabled`, which would drop the focus.
      aria-disabled={busy || undefined}
      aria-busy={busy}
      // Also keeps a form from being sent twice.
      onClick={busy ? (event) => event.preventDefault() : onClick}
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-control transition-colors duration-80 disabled:opacity-45 aria-disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
        LOOKS[look],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}
