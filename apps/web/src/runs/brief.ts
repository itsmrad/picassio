import { defaultBudgetUsd } from "@picassio/server/plan";
import type { Request } from "./server.ts";

/** What the form holds. */
export interface Brief {
  text: string;
  durationMs: number;
  language: string;
  narrator: boolean;
  captions: boolean;
  music: boolean;
  media: "none" | "images" | "video";
  mode: "auto" | "single" | "team";
  /** Who writes and draws when one model does it all. */
  model?: string;
  /** Stop after the script, to read it first. */
  review: boolean;
  /** null follows the length. */
  limitUsd: number | null;
}

export const FIRST: Brief = {
  text: "",
  durationMs: 60_000,
  language: "en",
  narrator: true,
  captions: true,
  music: false,
  media: "none",
  mode: "auto",
  review: true,
  limitUsd: null,
};

/** A kept model that is not offered any more counts as the strongest one. No models: not loaded yet. */
export const withOffered = (brief: Brief, models: { id: string }[]): Brief =>
  !brief.model || !models.length || models.some((m) => m.id === brief.model)
    ? brief
    : { ...brief, model: undefined };

export const limitOf = ({ limitUsd, durationMs }: Brief) =>
  limitUsd ?? defaultBudgetUsd(durationMs);

export const isReady = ({ text }: Brief) => text.trim().length >= 3;

export const toRequest = (brief: Brief, projectId: string): Request => ({
  projectId,
  brief: brief.text.trim(),
  durationMs: brief.durationMs,
  language: brief.language,
  captions: brief.captions || !brief.narrator,
  music: brief.music,
  media: brief.media,
  mode: brief.mode,
  justMakeIt: !brief.review,
  budgetUsd: limitOf(brief),
  ...(!brief.narrator && { voice: "none" as const }),
  ...(brief.mode === "single" && brief.model && { models: { lead: brief.model } }),
});

const MINUTE = 60_000;
export const LENGTHS = [
  15_000,
  30_000,
  45_000,
  ...[1, 2, 3, 5, 8, 10, 15, 20, 30].map((m) => m * MINUTE),
];
export const lengthName = (ms: number) =>
  ms < MINUTE ? `${ms / 1000} seconds` : ms === MINUTE ? "1 minute" : `${ms / MINUTE} minutes`;

const names = new Intl.DisplayNames(["en"], { type: "language" });
export const LANGUAGES =
  "en es pt fr de it nl pl tr ru uk ar hi bn ta te mr gu pa ur id vi th ja ko zh"
    .split(" ")
    .map((value) => ({ value, label: names.of(value) ?? value }));

export const SHAPES = [
  { value: "9:16", label: "Tall, 9:16", width: 1080, height: 1920 },
  { value: "16:9", label: "Wide, 16:9", width: 1920, height: 1080 },
  { value: "1:1", label: "Square, 1:1", width: 1080, height: 1080 },
  { value: "4:5", label: "Portrait, 4:5", width: 1080, height: 1350 },
];
