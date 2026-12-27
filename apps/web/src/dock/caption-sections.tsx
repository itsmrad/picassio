import {
  type CaptionStyle,
  type ClipOf,
  captionCues,
  captionWords,
  isTall,
  SAFE,
  type Track,
} from "@picassio/core";
import { captionStyleOf } from "@picassio/render";
import { useState } from "react";
import { useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { rewordCue } from "./clip-edits.ts";
import { ChoiceRow, ColorRow, Section, SliderRow, useClipEdit } from "./fields.tsx";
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
  const editor = useEditorStore();
  const { doc, preview, commit } = editor.getState();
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
        onSave={(wordsPerCue) =>
          commit("Change words at once", [
            ...ops({ wordsPerCue }),
            {
              type: "captions.set",
              trackId: track.id,
              clips: captionCues(captionWords(editor.getState().doc, track.id), wordsPerCue),
            },
          ])
        }
      />
      <SliderRow
        label="Height"
        value={Math.round((1 - style.y) * 100)}
        min={0}
        max={100}
        unit="%"
        reset={20}
        onShow={(v) => show(v === null ? null : { y: 1 - v / 100 })}
        onSave={(v) => save("Move captions", { y: 1 - v / 100 })}
      />
      {isTall(doc.canvas) && (style.y > SAFE.bottom || style.y < SAFE.top) && (
        <div className="flex items-center gap-2 text-sm text-warn">
          <p className="flex-1">Phone apps put buttons and text over this part of the picture.</p>
          <Button
            size="sm"
            onClick={() =>
              save("Move captions", { y: style.y < SAFE.top ? SAFE.top : SAFE.bottom - 0.03 })
            }
          >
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
  const text = clip.words.map((w) => w.text).join(" ");
  const [typed, setTyped] = useState<string | null>(null);
  const finish = () => {
    setTyped(null);
    if (typed?.trim() && typed !== text)
      save("Correct caption", () => ({ words: rewordCue(clip, typed) }));
  };
  return (
    <Textarea
      aria-label="Caption words"
      value={typed ?? text}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={finish}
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
