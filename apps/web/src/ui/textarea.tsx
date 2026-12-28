import type { ComponentProps } from "react";
import { cx, field } from "./cx.ts";

/** Grows with its text, up to the `max-h-*` you give it. */
export function Textarea({ className, rows = 2, ...rest }: ComponentProps<"textarea">) {
  return (
    <textarea
      rows={rows}
      className={cx(
        "field-sizing-content block w-full resize-none px-2 py-1.5 touch:min-h-11 touch:py-3 touch:text-lg",
        field,
        className,
      )}
      {...rest}
    />
  );
}
