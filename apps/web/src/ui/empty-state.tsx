import type { ReactNode } from "react";
import { cx } from "./cx.ts";

interface Props {
  title: string;
  /** What to do next. */
  hint?: ReactNode;
  /** Usually one button. */
  action?: ReactNode;
  /** When something went wrong, so that it is read out. */
  isError?: boolean;
  className?: string;
}

export function EmptyState({ title, hint, action, isError, className }: Props) {
  return (
    <div
      role={isError ? "alert" : undefined}
      className={cx("flex flex-col items-center justify-center gap-1 p-6 text-center", className)}
    >
      <p className="font-medium text-text-1">{title}</p>
      {hint && <p className="max-w-80 text-balance text-sm text-text-2">{hint}</p>}
      {action && <div className="mt-3 flex gap-2">{action}</div>}
    </div>
  );
}
