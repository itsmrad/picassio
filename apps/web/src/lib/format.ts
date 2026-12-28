const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
];
const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "5 minutes ago", "yesterday". */
export function ago(date: string | Date, now = Date.now()): string {
  const seconds = (new Date(date).getTime() - now) / 1000;
  for (const [unit, size] of STEPS) {
    if (-seconds >= size) return relative.format(Math.ceil(seconds / size), unit);
  }
  return "just now";
}

/** "0:26", "1:02:09". */
export function length(ms: number): string {
  const total = Math.round(ms / 1000);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const seconds = String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${seconds}` : `${m}:${seconds}`;
}

const IN_FULL: Record<string, string> = { lat: "Latitude", lon: "Longitude" };

/** "endFrame" becomes "End frame". */
export const labelOf = (name: string) => {
  if (Object.hasOwn(IN_FULL, name)) return IN_FULL[name]!;
  const spaced = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/** "beach.mp4" becomes "beach". */
export const withoutEnding = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, "") || name;
