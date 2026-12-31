import {
  type Clip,
  type ClipType,
  findClip,
  isSourced,
  spokenWords,
  type Track,
} from "@picassio/core";
import { useEffect, useMemo } from "react";
import { useEditor } from "../editor/store.ts";
import { ThisShot } from "../films/this-shot.tsx";
import { clipName } from "../timeline/clip.tsx";
import { Input } from "../ui/input.tsx";
import { CaptionSections } from "./caption-sections.tsx";
import { CleanUp } from "./clean-up.tsx";
import { isAnimated } from "./clip-edits.ts";
import { shared, useClipEdit, useTyping } from "./fields.tsx";
import { FrameSections } from "./frame-sections.tsx";
import { GraphicSections } from "./graphic-sections.tsx";
import { LostGraphics } from "./lost-graphics.tsx";
import { MissingLetters } from "./missing-letters.tsx";
import { useDock } from "./open.ts";
import { ProjectSettings } from "./project-settings.tsx";
import { SmartEdits } from "./smart-edits.tsx";
import { SoundSection } from "./sound-section.tsx";
import { TextSections } from "./text-sections.tsx";
import { TimingSection } from "./timing-section.tsx";
import { useTranscripts } from "./use-transcripts.ts";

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

/** A new selection starts at the top of the panel. */
const toTop = (panel: HTMLElement | null) =>
  panel?.closest('[role="tabpanel"]')?.scrollTo({ top: 0 });

/** Controls for what is selected. Only sections that fit every selected clip are shown. */
export function Inspector() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const cutting = useDock((s) => s.cutting);
  const found = selection.flatMap((id) => findClip(doc, id) ?? []);
  const key = selection.join();
  useEffect(() => {
    if (cutting !== null && cutting !== key) useDock.setState({ cutting: null });
  }, [cutting, key]);
  if (!found.length) {
    return (
      <div ref={toTop}>
        <ThisShot />
        <ProjectSettings />
        <SmartEdits found={found} locked={false} />
      </div>
    );
  }

  const clips = found.map((f) => f.clip);
  if (cutting === key) return <PartsToCut clips={clips} />;
  const framed = all(clips, isAnimated);
  const texts = all(clips, (c) => c.type === "text");
  const captions = all(clips, (c) => c.type === "caption");
  const graphics = all(clips, (c) => c.type === "graphic");
  const sounding = all(clips, (c) => c.type === "video" || c.type === "audio")?.filter(
    (c) => doc.assets[c.assetId]?.hasAudio ?? true,
  );
  const locked = found.find((f) => f.track.locked)?.track;
  const settings = {
    disabled: !!locked,
    className: "min-w-0 disabled:pointer-events-none disabled:opacity-45",
  };

  return (
    <div key={key} ref={toTop} className="pb-4">
      <Heading
        clips={clips}
        track={shared(found, (f) => f.track)}
        alike={!!(framed || captions || all(clips, isSourced))}
      />
      {locked && (
        <p className="px-4 pb-3 text-sm text-warn">
          {locked.name} is locked. Unlock it in the timeline to make changes.
        </p>
      )}
      <MissingLetters doc={doc} clipIds={selection} className="px-4 pb-3" />
      <LostGraphics doc={doc} clipIds={selection} className="px-4 pb-3" />
      <fieldset {...settings}>
        {clips.length === 1 && <ThisShot clip={clips[0]} />}
        {texts && <TextSections clips={texts} />}
        {captions && <CaptionSections clips={captions} track={found[0]!.track} />}
        {graphics && <GraphicSections clips={graphics} />}
        <TimingSection clips={clips} />
        {framed && <FrameSections clips={framed} />}
      </fieldset>
      <SmartEdits found={found} locked={!!locked} />
      <fieldset {...settings}>
        {sounding?.length === clips.length && <SoundSection clips={sounding} />}
      </fieldset>
    </div>
  );
}

/** In place of the clip's settings, until something is cut or another clip is selected. */
function PartsToCut({ clips }: { clips: Clip[] }) {
  const doc = useEditor((s) => s.doc);
  const { transcripts } = useTranscripts(
    useEditor((s) => s.projectId),
    doc,
  );
  const words = useMemo(() => spokenWords(doc, transcripts), [doc, transcripts]);
  const back = () => useDock.setState({ cutting: null, wanted: "cut" });
  return <CleanUp doc={doc} words={words} clips={clips} back="Clip" onBack={back} />;
}

function Heading({
  clips,
  track,
  alike,
}: {
  clips: Clip[];
  track: Track | null;
  /** Whether there is anything below that changes all of them. */
  alike: boolean;
}) {
  const [only] = clips;
  if (clips.length > 1 || !only) {
    return (
      <div className="px-4 pt-1.5 pb-2.5">
        <h2 className="font-semibold leading-7 touch:leading-11">{clips.length} clips</h2>
        <p className="text-sm text-text-3">
          {alike
            ? "Changes apply to all of them."
            : "These kinds have no settings in common. Select clips of one kind."}
        </p>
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
  const assets = useEditor((s) => s.doc.assets);
  const { typed, setTyped, end } = useTyping((next) => {
    const name = next.trim();
    if (name !== clip.name) save("Rename clip", () => ({ name }));
  });
  return (
    <Input
      aria-label="Clip name"
      className="-mx-2 w-[calc(100%+16px)] text-ellipsis bg-transparent font-semibold not-focus:placeholder:text-text-1"
      placeholder={clipName({ ...clip, name: "" }, assets)}
      maxLength={200}
      value={typed ?? clip.name}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={end}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setTyped(null);
      }}
    />
  );
}
