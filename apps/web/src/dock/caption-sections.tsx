import {
  type CaptionStyle,
  type ClipOf,
  captionLook,
  captionWords,
  isTall,
  SAFE,
  safeCaptionY,
  type Track,
} from "@picassio/core";
import { captionStyleOf } from "@picassio/render";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { cueProblem, cuesThatFit, rewordCue, TOO_MANY_CUES } from "./clip-edits.ts";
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
  const canvas = useEditor((s) => s.doc.canvas);
  const { say } = useEditorStore().getState();
  const { preview, commit, saved } = useEdits();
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
        label="Words shown"
        value={style.wordsPerCue}
        min={1}
        max={12}
        onShow={(wordsPerCue) => show(wordsPerCue === null ? null : { wordsPerCue })}
        onSave={(asked) => {
          const doc = saved();
          const before = doc.tracks.find((t) => t.id === track.id);
          // Grouping again would undo captions that were split or joined by hand.
          if (!before || captionStyleOf(before).wordsPerCue === asked) return;
          const cues = cuesThatFit(captionWords(doc, track.id), asked);
          if (!cues) return say(TOO_MANY_CUES, "error");
          const { clips, wordsPerCue, notice } = cues;
          const set = { type: "captions.set" as const, trackId: track.id, clips };
          if (commit("Change words at once", [...ops({ wordsPerCue }), set]) && notice) say(notice);
        }}
      />
      <SliderRow
        label="From bottom"
        value={Math.round((1 - style.y) * 100)}
        min={0}
        max={100}
        unit="%"
        reset={Math.round((1 - captionLook({ canvas }, "classic").y) * 100)}
        onShow={(v) => show(v === null ? null : { y: 1 - v / 100 })}
        onSave={(v) => save("Move captions", { y: 1 - v / 100 })}
      />
      {isTall(canvas) && (style.y > SAFE.bottom || style.y < SAFE.top) && (
        <div className="flex items-center gap-2 text-sm text-warn">
          <p className="flex-1">Phone apps put buttons and text over this part of the picture.</p>
          <Button size="sm" onClick={() => save("Move captions", { y: safeCaptionY(style) })}>
            Move
          </Button>
        </div>
      )}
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
      dir="auto"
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
