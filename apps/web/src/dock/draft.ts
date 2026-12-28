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

/** Only pictures and clips can start from files of the library. */
export const takesFiles = (kind: Kind) => kind === "image" || kind === "video";

/** The models for this kind. One that was replaced is only there while it is chosen. */
export const offered = (models: MediaModel[], { kind, models: chosen }: Draft) =>
  models.filter((m) => m.kind === kind && (!m.old || m.id === chosen[kind]));

/** The chosen model, or else the first that has a key and can start from the chosen files. */
export function modelOf(models: MediaModel[], draft: Draft): MediaModel | undefined {
  const ofKind = offered(models, draft);
  const chosen = ofKind.find((m) => m.id === draft.models[draft.kind]);
  if (chosen) return chosen;
  const files = takesFiles(draft.kind) ? draft.references : [];
  const video = files.some((r) => r.kind === "video");
  const pictures = files.filter((r) => r.kind === "image").length;
  const fitting = ofKind.filter(({ references }) => {
    const { min, max } = references?.image ?? { min: 0, max: 0 };
    return !!references?.video === video && pictures >= min && pictures <= max;
  });
  return fitting.find((m) => m.available) ?? fitting[0] ?? ofKind[0];
}

/** The request for one version, with only the settings this model has. */
export function requestOf(draft: Draft, model: MediaModel, projectId: string): GenerateRequest {
  const { durationMs, references, endFrame } = draft;
  const has = (list: string[] | undefined, value: string | undefined) =>
    value !== undefined && list?.includes(value) ? value : undefined;
  const length = model.durationMs;
  return {
    kind: draft.kind,
    model: model.id,
    prompt: draft.prompt.trim(),
    projectId,
    aspect: has(model.aspects, draft.aspect),
    resolution: has(model.resolutions, draft.resolution),
    durationMs: length && durationMs && Math.min(length.max, Math.max(length.min, durationMs)),
    voice: model.voices?.find((v) => v.id === draft.voice)?.id,
    referenceAssetIds: takesFiles(draft.kind) ? references.map((r) => r.id) : [],
    params: {
      ...(model.sound && !draft.sound && { sound: false }),
      ...(model.endFrame && endFrame && references.length && { endFrameAssetId: endFrame.id }),
      ...(model.references?.video && draft.startMs > 0 && { startMs: draft.startMs }),
      ...(model.lyrics && draft.lyrics.trim() && { lyrics: draft.lyrics.trim() }),
      ...(loops(model) && draft.loop && { loop: true }),
      ...(model.voices && draft.speed !== 1 && { speed: draft.speed }),
    },
  };
}

// shortcut: only one service makes loops, and the list of models does not say so. Use a field of
// the model when a second one does.
export const loops = (model: MediaModel) => model.kind === "sfx" && model.provider === "elevenlabs";

type Given = NonNullable<GenerateRequest["references"]>[number];
const startsIt = ({ role }: Given) => role === "firstFrame" || role === "base";

/**
 * What the form has no field for, in words. Empty when it can show everything.
 * shortcut: characters, places, styles, and voices are left out. Until the form can show them.
 */
export function leftOut({ references = [], params }: GenerateRequest): string {
  const names = references.flatMap((given) => {
    if (startsIt(given)) return [];
    // The form takes a picture to end on only next to one to start from.
    if (given.role === "lastFrame") return references.some(startsIt) ? [] : ["the last picture"];
    return [given.name ?? `a ${given.role}`];
  });
  return [...names, ...(params?.soundAssetId ? ["the voice"] : [])].join(", ");
}

/** The form, filled in with the settings something was made with. */
export function draftFrom(request: GenerateRequest, assets: Reference[]): Partial<Draft> {
  const { kind, prompt, model, aspect, resolution, durationMs, voice } = request;
  const { params = {}, referenceAssetIds = [], references = [] } = request;
  const first = references.filter(startsIt).map((r) => r.assetId);
  const last = params.endFrameAssetId ?? references.find((r) => r.role === "lastFrame")?.assetId;
  const find = (id: string): Reference =>
    assets.find((a) => a.id === id) ?? { id, kind: "image", name: "Removed file" };
  return {
    kind,
    prompt,
    models: { ...useDraft.getState().models, [kind]: model },
    references: [...referenceAssetIds, ...first].map(find),
    endFrame: last ? find(last) : null,
    aspect,
    resolution,
    durationMs,
    voice,
    startMs: params.startMs ?? 0,
    speed: params.speed ?? 1,
    sound: params.sound ?? true,
    loop: params.loop ?? false,
    lyrics: params.lyrics ?? "",
  };
}

export const dollars = (usd: number) =>
  usd === 0 ? "free" : usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;

export function aboutHowLong(seconds: number): string {
  if (seconds < 50) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
}
