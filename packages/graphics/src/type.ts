import type { Theme } from "./theme.ts";

export type Role = "hero" | "title" | "heading" | "quote" | "body" | "label" | "caption" | "code";

interface RoleStyle {
  font: "display" | "text" | "mono";
  /** Largest and smallest size, in pixels on a 1080 px short side. */
  max: number;
  min: number;
  line: number;
}

const ROLES: Record<Role, RoleStyle> = {
  hero: { font: "display", max: 260, min: 84, line: 0.98 },
  title: { font: "display", max: 128, min: 60, line: 1.04 },
  heading: { font: "display", max: 68, min: 42, line: 1.1 },
  quote: { font: "display", max: 104, min: 50, line: 1.14 },
  body: { font: "text", max: 52, min: 34, line: 1.24 },
  label: { font: "text", max: 40, min: 28, line: 1.18 },
  caption: { font: "text", max: 30, min: 26, line: 1.25 },
  code: { font: "mono", max: 40, min: 26, line: 1.5 },
};

/** For every shape: a short text grows until it fills its place, and small print can be read on a phone. */
const FITTED: Record<Role, RoleStyle> = {
  ...ROLES,
  title: { ...ROLES.title, max: 190 },
  heading: { ...ROLES.heading, max: 84 },
  quote: { ...ROLES.quote, max: 170 },
  body: { ...ROLES.body, max: 58 },
  label: { ...ROLES.label, max: 48 },
  caption: { ...ROLES.caption, max: 36, min: 28 },
};

export const roleOf = (role: Role, fitted: boolean) => (fitted ? FITTED : ROLES)[role];

export interface FontStyle {
  family: string;
  weight: number;
  uppercase: boolean;
  tracking: number;
}

export function fontFor(theme: Theme, role: Role): FontStyle {
  const { display, text, mono } = theme.fonts;
  const { font } = ROLES[role];
  if (font === "display") return display;
  if (font === "mono") return { family: mono.family, weight: 500, uppercase: false, tracking: 0 };
  return { ...text, uppercase: false, tracking: 0 };
}

/** Scripts that join letters or stack marks: no letter spacing, no all-caps, more line height. */
export const isJoinedScript = (text: string) =>
  /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0fff]/.test(text);
