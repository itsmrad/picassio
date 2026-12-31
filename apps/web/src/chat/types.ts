import type { Op } from "@picassio/core";

/** What the chat shows. `server.ts` is the only file that knows how the server spells these. */

export type Attachment =
  | { type: "clips"; clipIds: string[] }
  | { type: "range"; startMs: number; endMs: number }
  | { type: "file"; assetId: string };

/** `edit` changes the project. `propose` shows the change first. */
export type Mode = "edit" | "propose";

/** What a person sees of the making of a film. */
export const PHASES = ["Words", "Pictures", "Filming", "Sound"] as const;
export type Phase = (typeof PHASES)[number];

export interface Step {
  id: string;
  /** Of the film that it is a part of. */
  phase?: Phase;
  /** Shown until the answer ends. */
  note?: string;
  /** What is being done, or what came of it: "Removed 14 pauses, 9.2 s shorter". */
  text: string;
  /** `corrected`: it failed, and a later step of the same kind worked. */
  status: "running" | "done" | "failed" | "corrected";
  /** Why it failed, when the person can do something about it. */
  why?: string;
  offer?: Offer;
  /** A picture or a clip that was made, and is shown. */
  file?: string;
}

/** A price that waits for a yes: of a plan, or of more of what stopped at its limit. */
export interface Offer {
  kind: "plan" | "more";
  lines: { label: string; text: string }[];
  items: { what: string; usd: number }[];
  /** The parts that cost nothing. */
  free?: string;
  notes: string[];
  usd: number;
  upToUsd: number;
  status: "open" | "agreed" | "declined";
}
export type Part = { type: "text"; text: string } | ({ type: "step" } & Step);

/** One edit a turn made, from the project's history. */
export interface Edit {
  revision: number;
  label: string;
  undone: boolean;
}

export type TurnStatus = "queued" | "running" | "done" | "stopped" | "failed";
export const isActive = ({ status }: { status: TurnStatus }) =>
  status === "running" || status === "queued";

/** One request and the answer to it. */
export interface Turn {
  /** Of the answer. */
  id: string;
  prompt: string;
  attachments: Attachment[];
  mode: Mode;
  status: TurnStatus;
  parts: Part[];
  error: string | null;
  errorCode: string | null;
  /** Its edits carry this id in the project's history. */
  groupId: string;
  proposal: { status: "open" | "applied" | "dismissed"; labels: string[]; ops: Op[] } | null;
  /** Files that are still being made. The chat goes on by itself when they are ready. */
  waitsFor: string[];
  /** No person asked: why the chat went on by itself. */
  goesOn?: string;
  costUsd: number | null;
  /** Written by a program on this computer, with the person's own subscription. */
  onSubscription?: boolean;
  /** Tried again: the cost and time are of the last try only. */
  retried: boolean;
  startedAt: string;
  durationMs: number | null;
}

export interface Chat {
  id: string;
  title: string;
  updatedAt: string;
}

export interface NewTurn {
  /** Made here, so that a message sent twice after a lost reply is still one message. */
  id: string;
  text: string;
  attachments: Attachment[];
  mode: Mode;
  /** Undefined until the list has loaded: the server uses its usual one. */
  model: string | undefined;
}
