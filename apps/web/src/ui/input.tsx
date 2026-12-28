import type { ComponentProps } from "react";
import { cx, field } from "./cx.ts";

interface Props extends Omit<ComponentProps<"input">, "size"> {
  size?: "sm" | "md" | "lg";
}
/** Give it an `aria-label`, or put it in a `Field`. */
export function Input({ size = "md", className, ...rest }: Props) {
  return (
    <input
      className={cx(
        // Below 16 pixels an iPhone zooms in on the field.
        "w-full min-w-0 touch:text-lg",
        field,
        size === "sm" && "h-6 px-2 text-sm touch:h-11",
        size === "md" && "h-7 px-2 touch:h-11",
        size === "lg" && "h-9 px-3 touch:h-11",
        className,
      )}
      {...rest}
    />
  );
}
