import { cx } from "./cx.ts";

/** Grey shapes for what is on its way, but only when that is slow enough to notice. */
export const Loading = ({ what, className }: { what?: string; className?: string }) => (
  <div role="status" className={cx("flex animate-late flex-col gap-3", className)}>
    <span className="sr-only">Loading {what}</span>
    {["w-2/5", "w-full", "w-4/5"].map((width) => (
      <div key={width} className={cx("h-7 rounded-control bg-bg-0", width)} />
    ))}
  </div>
);
