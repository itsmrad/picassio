import { clock } from "../chat/words.ts";

/** Values of a style by field key. The server's list of fields says what each one accepts. */
export type Values = Record<string, unknown>;

/** The part of a JSON schema that decides how a field is edited. */
export interface Accepts {
  type?: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  pattern?: string;
  anyOf?: Accepts[];
  items?: Accepts;
}
export interface FieldInfo {
  key: string;
  label: string;
  accepts: Accepts;
}

/** What people see together. Keys belong to the first part whose word they start with. */
export const SECTIONS = [
  { title: "Captions", starts: ["captions", "text"] },
  { title: "Colours and picture", starts: ["color", "frame", "format"] },
  { title: "Pace and cuts", starts: ["pace", "cuts"] },
  { title: "Movement", starts: ["zoom", "camera", "effects"] },
  { title: "Voice, music, and sound", starts: ["voice", "music", "sound"] },
  { title: "Opening and story", starts: ["hook", "story"] },
  { title: "Drawing", starts: ["look"] },
];

export type Kind = "yes" | "choice" | "color" | "number" | "text" | "shown";
/** `shown` values can be locked but not typed: they have many parts. */
export function kindOf({ accepts }: FieldInfo): Kind {
  const main = accepts.anyOf?.find((a) => a.type !== "null") ?? accepts;
  if (main.enum) return "choice";
  if (main.type === "boolean") return "yes";
  if (main.type === "number") return "number";
  if (main.type === "string") return main.pattern?.includes("#") ? "color" : "text";
  return "shown";
}

/** Shown as `value / scale` with this unit. */
export function unitOf({ key, accepts }: FieldInfo): { unit: string; scale: number; step: number } {
  if (key.endsWith("Ms")) return { unit: " s", scale: 1000, step: 0.05 };
  if (key.endsWith("Db") || /^sound\.(loudness|range)$/.test(key))
    return { unit: " dB", scale: 1, step: 1 };
  if (key === "music.bpm") return { unit: " BPM", scale: 1, step: 1 };
  if (key === "zoom.punchScale") return { unit: "x", scale: 1, step: 0.05 };
  if (key === "zoom.drift") return { unit: "% a second", scale: 1, step: 0.1 };
  if (accepts.maximum === 1 && accepts.minimum === 0) {
    const fine = /\.(size|lineWeight)$/.test(key);
    return { unit: "%", scale: 0.01, step: fine ? 0.1 : 1 };
  }
  return { unit: "", scale: 1, step: 0.1 };
}

const NAMES: Record<string, string> = {
  cut: "Hard cut",
  fadeBlack: "Through black",
  fadeWhite: "Through white",
  slideLeft: "Slide left",
  slideRight: "Slide right",
  slideUp: "Slide up",
  slideDown: "Slide down",
  inOut: "Slow in and out",
  in: "Slow in",
  out: "Slow out",
  color: "Colour",
  sans: "Plain",
};
export const nameOf = (value: string) =>
  NAMES[value] ?? value.charAt(0).toUpperCase() + value.slice(1);

/** A mix such as `{ cut: 0.8, crossfade: 0.2 }`, biggest first, without the traces. */
export const sharesOf = (value: unknown): Array<[string, number]> =>
  Object.entries((value ?? {}) as Record<string, number>)
    .filter(([, share]) => share >= 0.01)
    .sort((a, b) => b[1] - a[1]);

export const sureness = (confidence: number) =>
  confidence >= 0.75 ? "Sure" : confidence >= 0.45 ? "Likely" : "A guess";

/** Shots of a video in this style, as lengths in ms: the typical length, bent by the curve. */
export function rhythm(values: Values, lengthMs = 30_000): number[] {
  const typical = Math.max(200, Number(values["pace.shotMs"] ?? 0));
  const curve = (values["pace.curve"] as number[] | undefined) ?? [];
  const shots: number[] = [];
  for (let at = 0; at < lengthMs; ) {
    const bend = curve[Math.floor((at / lengthMs) * 10)] || 1;
    const shot = Math.min(lengthMs - at, Math.max(100, typical * bend));
    shots.push(shot);
    at += shot;
  }
  return shots;
}

/** "1:02 long, 41 shots" */
export const aboutShots = (durationMs: number, shots: number) =>
  `${clock(Math.round(durationMs / 1000) * 1000)} long, ${shots} ${shots === 1 ? "shot" : "shots"}`;
