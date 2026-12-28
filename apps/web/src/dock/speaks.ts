import {
  type Clip,
  isSourced,
  type ProjectDoc,
  type SourcedClip,
  type Track,
} from "@picassio/core";

export interface Found<C extends Clip = Clip> {
  clip: C;
  track: Track;
}

/** Whether someone may be talking in a clip. */
export const speaks = (doc: ProjectDoc, found: Found): found is Found<SourcedClip> => {
  const { clip, track } = found;
  if (track.muted || track.role === "music" || track.role === "sfx") return false;
  return isSourced(clip) && !clip.muted && doc.assets[clip.assetId]?.hasAudio !== false;
};
