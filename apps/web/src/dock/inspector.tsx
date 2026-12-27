import { type Clip, type ClipType, findClip, type Track } from "@picassio/core";
import { useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Input } from "../ui/input.tsx";
import { CaptionSections } from "./caption-sections.tsx";
import { isAnimated } from "./clip-edits.ts";
import { shared, useClipEdit } from "./fields.tsx";
import { FrameSections } from "./frame-sections.tsx";
import { GraphicSections } from "./graphic-sections.tsx";
import { MissingLetters } from "./missing-letters.tsx";
import { ProjectSettings } from "./project-settings.tsx";
import { SoundSection } from "./sound-section.tsx";
import { TextSections } from "./text-sections.tsx";
import { TimingSection } from "./timing-section.tsx";

const KIND: Record<ClipType, string> = {
  video: "Video",
  image: "Picture",
  audio: "Sound",
  text: "Text",
  caption: "Caption",
  graphic: "Graphic",
};

/** Narrows a list only when every clip passes. */
const all = <C extends Clip>(clips: Clip[], is: (clip: Clip) => clip is C): C[] | null =>
  clips.every(is) ? (clips as C[]) : null;

/** Controls for what is selected. Only sections that fit every selected clip are shown. */
export function Inspector() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const found = selection.flatMap((id) => findClip(doc, id) ?? []);
  if (!found.length) return <ProjectSettings />;

  const clips = found.map((f) => f.clip);
  const key = selection.join();
  const framed = all(clips, isAnimated);
  const texts = all(clips, (c) => c.type === "text");
  const captions = all(clips, (c) => c.type === "caption");
  const graphics = all(clips, (c) => c.type === "graphic");
  const sounding = all(clips, (c) => c.type === "video" || c.type === "audio")?.filter(
    (c) => doc.assets[c.assetId]?.hasAudio ?? true,
  );
  const locked = found.find((f) => f.track.locked)?.track;

  return (
    <div key={key} className="pb-4">
      <Heading clips={clips} track={shared(found, (f) => f.track)} />
      {locked && (
        <p className="px-4 pb-3 text-sm text-warn">
          {locked.name} is locked. Unlock it in the timeline to make changes.
        </p>
      )}
      <MissingLetters doc={doc} clipIds={selection} className="px-4 pb-3" />
      <fieldset
        disabled={!!locked}
        className="min-w-0 disabled:pointer-events-none disabled:opacity-45"
      >
        {texts && <TextSections clips={texts} />}
        {captions && <CaptionSections clips={captions} track={found[0]!.track} />}
        {graphics && <GraphicSections clips={graphics} />}
        <TimingSection clips={clips} />
        {framed && <FrameSections clips={framed} />}
        {sounding?.length === clips.length && <SoundSection clips={sounding} />}
      </fieldset>
    </div>
  );
}

function Heading({ clips, track }: { clips: Clip[]; track: Track | null }) {
  const [only] = clips;
  if (clips.length > 1 || !only) {
    return (
      <div className="px-4 pt-1.5 pb-2.5">
        <h2 className="font-semibold">{clips.length} clips</h2>
        <p className="text-sm text-text-3">Changes apply to all of them.</p>
      </div>
    );
  }
  return (
    <div className="px-4 pt-1.5 pb-2.5">
      <NameField clip={only} />
      <p className="text-sm text-text-3">
        {KIND[only.type]}
        {track && ` on ${track.name}`}
      </p>
    </div>
  );
}

/** Looks like a title until it is edited. */
function NameField({ clip }: { clip: Clip }) {
  const { save } = useClipEdit([clip]);
  const [typed, setTyped] = useState<string | null>(null);
  const finish = () => {
    const name = typed?.trim();
    setTyped(null);
    if (name !== undefined && name !== clip.name) save("Rename clip", () => ({ name }));
  };
  return (
    <Input
      aria-label="Clip name"
      className="-mx-2 w-[calc(100%+16px)] bg-transparent font-semibold"
      placeholder={clip.type === "text" ? clip.text.replace(/\s+/g, " ") : KIND[clip.type]}
      maxLength={200}
      value={typed ?? clip.name}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setTyped(null);
      }}
    />
  );
}
