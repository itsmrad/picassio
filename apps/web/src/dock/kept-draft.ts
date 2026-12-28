import type { InferRequestType, InferResponseType } from "hono/client";
import { create } from "zustand";
import type { api } from "../lib/api.ts";
import type { Asset } from "./assets.ts";

export type MediaModel = InferResponseType<typeof api.generate.models.$get>[number];
export type GenerateRequest = InferRequestType<typeof api.generate.$post>["json"];
export type Kind = GenerateRequest["kind"];

/** What an asset made here remembers about how it was made. */
export const generationOf = (asset: Asset) =>
  asset.generation as { request: GenerateRequest; costUsd: number | null } | null;

export type Reference = Pick<Asset, "id" | "kind" | "name">;

/** What the form holds. A setting that is missing is left to the model. */
export interface Draft {
  kind: Kind;
  prompt: string;
  /** Chosen by the person, for each kind. */
  models: Partial<Record<Kind, string>>;
  references: Reference[];
  endFrame: Reference | null;
  aspect?: string;
  resolution?: string;
  durationMs?: number;
  /** Where to start in the clip that is changed. */
  startMs: number;
  voice?: string;
  speed: number;
  sound: boolean;
  loop: boolean;
  lyrics: string;
  versions: number;
  /** Put the first result at the playhead. */
  place: boolean;
}

const EMPTY: Draft = {
  kind: "image",
  prompt: "",
  models: {},
  references: [],
  endFrame: null,
  startMs: 0,
  speed: 1,
  sound: true,
  loop: false,
  lyrics: "",
  versions: 1,
  place: false,
};

/** Kept outside the panel, so that changing tabs loses nothing. */
export const useDraft = create<Draft>()(() => EMPTY);
export const change = (part: Partial<Draft>) => useDraft.setState(part);
export const forgetDraft = () => useDraft.setState(EMPTY, true);
