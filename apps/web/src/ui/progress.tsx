import { cx } from "./cx.ts";

interface Props {
  /** 0 to 1. */
  value: number;
  label: string;
  className?: string;
}

export function Progress({ value, label, className }: Props) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cx("h-0.75 overflow-hidden rounded-full bg-bg-3", className)}
    >
      <div className="h-full bg-text-1" style={{ width: `${percent}%` }} />
    </div>
  );
}
