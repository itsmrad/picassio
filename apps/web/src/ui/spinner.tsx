import { LoaderCircle } from "lucide-react";
import { cx } from "./cx.ts";

/** For work of unknown length. Use `Progress` when there is a real percentage. */
export const Spinner = ({ className }: { className?: string }) => (
  <LoaderCircle aria-hidden className={cx("size-4 animate-spin", className)} strokeWidth={1.5} />
);
