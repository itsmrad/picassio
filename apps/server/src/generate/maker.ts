import type { Transcript } from "../speech/types.ts";
import type { FinalRequest } from "./request.ts";

/** A local copy of a picture, clip, or sound to start from, in a format and size every model takes. */
export interface Reference {
  role: "image" | "video" | "firstFrame" | "endFrame" | "sound";
  path: string;
  mime: string;
}

export interface Making {
  ownerId: string;
  key: string;
  request: FinalRequest;
  /** How long this usually takes. */
  seconds: number;
  references(): Promise<Reference[]>;
  /** What an earlier try saved after the provider took the request. */
  sent: Record<string, string> | null;
  /** Keeps `sent` for a later try. Null: the provider will not charge after all. */
  save(sent: Record<string, string> | null): Promise<void>;
  signal: AbortSignal;
  progress(fraction: number, message?: string): void;
}
export interface Made {
  mime: string;
  source: Uint8Array | { url: string; mime?: string };
  transcript?: Transcript;
  /** What the provider calls this request. fal says it earlier, in what is saved. */
  requestId?: string;
  /** What it really cost, when the provider says so. */
  costUsd?: number;
}
export interface Maker {
  make(making: Making): Promise<Made>;
}
