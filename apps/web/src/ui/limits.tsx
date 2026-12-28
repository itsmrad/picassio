import { ago } from "../lib/format.ts";
import { Progress } from "./progress.tsx";

interface Window {
  id: "hours" | "week";
  /** 0 to 1. */
  used: number;
  resetsAt: number;
}
export type Limits = { at: number; windows: Window[] } | null;

const NAMES = { hours: "5 hours", week: "Week" };
const DAY_MS = 86_400_000;

export const percentLeft = ({ used }: Pick<Window, "used">) => Math.round((1 - used) * 100);

/** "14:00" today, and "Thu 15:00" for later days. */
export function whenItResets(resetsAt: number, now = Date.now()) {
  const time = { hour: "2-digit", minute: "2-digit" } as const;
  return new Date(resetsAt).toLocaleString(
    undefined,
    resetsAt - now < DAY_MS ? time : { weekday: "short", ...time },
  );
}

/** One line under the chat: how much of the subscription is left. */
export function LimitsLine({ limits }: { limits: Limits }) {
  return (
    <p className="px-1.5 text-sm text-text-2">
      {limits
        ? limits.windows.map((w) => (
            <span key={w.id} className={`mr-3 inline-block ${w.used >= 0.85 ? "text-warn" : ""}`}>
              {NAMES[w.id]}: {percentLeft(w)}% left, resets {whenItResets(w.resetsAt)}
            </span>
          ))
        : "How much of your plan is left shows after the next answer."}
    </p>
  );
}

/** The same, with bars, for Settings. */
export function LimitsBars({ limits }: { limits: NonNullable<Limits> }) {
  return (
    <div className="grid max-w-80 gap-3 pt-2">
      {limits.windows.map((w) => (
        <div key={w.id} className="grid gap-1">
          <p className="flex justify-between gap-2 text-sm">
            <span>
              {NAMES[w.id]}: {percentLeft(w)}% left
            </span>
            <span className="text-text-2">resets {whenItResets(w.resetsAt)}</span>
          </p>
          <Progress label={`${NAMES[w.id]}, left`} value={1 - w.used} />
        </div>
      ))}
      <p className="text-sm text-text-2">
        As of {ago(new Date(limits.at))}. Each answer updates it.
      </p>
    </div>
  );
}
