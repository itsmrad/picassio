import type { CaptionStyle, ClipOf, Track } from "@picassio/core";
import { captionStyleOf } from "@picassio/render";
import { useEditorStore } from "../editor/store.ts";
import { Textarea } from "../ui/textarea.tsx";
import { cueProblem, rewordCue } from "./clip-edits.ts";
import {
  ChoiceRow,
  ColorRow,
  Section,
  SliderRow,
  useClipEdit,
  useEdits,
  useTyping,
} from "./fields.tsx";
import { StyleFields } from "./style-fields.tsx";

type CaptionClip = ClipOf<"caption">;

const HIGHLIGHTS: [CaptionStyle["highlight"], string][] = [
  ["none", "None"],
  ["color", "Colour"],
  ["box", "Box"],
  ["pop", "Pop"],
  ["karaoke", "Fill as spoken"],
  ["reveal", "Appear as spoken"],
];

/** The look belongs to the track, so a change restyles every caption on it. */
export function CaptionSections({ clips, track }: { clips: CaptionClip[]; track: Track }) {
  return (
    <>
      {clips.length === 1 && (
        <Section title="Words">
          <CueText clip={clips[0]!} />
        </Section>
      )}
      <CaptionLook track={track} />
    </>
  );
}

export function CaptionLook({ track }: { track: Track }) {
  const { preview, commit } = useEdits();
  const style = captionStyleOf(track);
  const ops = (patch: Partial<CaptionStyle>) => [
    {
      type: "track.update" as const,
      trackId: track.id,
      patch: { captionStyle: { ...style, ...patch } },
    },
  ];
  const show = (patch: Partial<CaptionStyle> | null) => preview(patch && ops(patch));
  const save = (label: string, patch: Partial<CaptionStyle>) => commit(label, ops(patch));
  return (
    <Section title="Look of all captions">
      <ChoiceRow
        label="Spoken word"
        value={style.highlight}
        options={HIGHLIGHTS}
        onSave={(highlight) => save("Change highlight", { highlight })}
      />
      {style.highlight !== "none" && (
        <ColorRow
          label="Highlight"
          value={style.highlightColor}
          onShow={(highlightColor) => show({ highlightColor })}
          onSave={(highlightColor) => save("Change highlight colour", { highlightColor })}
        />
      )}
      <SliderRow
        label="Distance from bottom"
        value={Math.round((1 - style.y) * 100)}
        min={0}
        max={100}
        unit="%"
        reset={20}
        onShow={(v) => show(v === null ? null : { y: 1 - v / 100 })}
        onSave={(v) => save("Move captions", { y: 1 - v / 100 })}
      />
      <StyleFields
        styles={[style.text]}
        onShow={(patch) => show(patch && { text: { ...style.text, ...patch(style.text) } })}
        onSave={(label, patch) => save(label, { text: { ...style.text, ...patch(style.text) } })}
      />
    </Section>
  );
}

function CueText({ clip }: { clip: CaptionClip }) {
  const { save } = useClipEdit([clip]);
  const { say } = useEditorStore().getState();
  const text = clip.words.map((w) => w.text).join(" ");
  const { typed, setTyped, end } = useTyping((next) => {
    if (!next.trim() || next === text) return true;
    const problem = cueProblem(next);
    if (problem) say(problem, "error");
    else save("Correct caption", () => ({ words: rewordCue(clip, next) }));
    return !problem;
  });
  return (
    <Textarea
      aria-label="Caption words"
      value={typed ?? text}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={end}
      onKeyDown={(event) => {
        if (event.key === "Escape") setTyped(null);
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}
