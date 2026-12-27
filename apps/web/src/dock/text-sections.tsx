import type { ClipOf, TextAnimation } from "@picassio/core";
import { useState } from "react";
import { useEditorStore } from "../editor/store.ts";
import { Textarea } from "../ui/textarea.tsx";
import { ChoiceRow, Section, shared, useClipEdit } from "./fields.tsx";
import { StyleFields } from "./style-fields.tsx";

type TextClip = ClipOf<"text">;

const ANIMATIONS: [TextAnimation, string][] = [
  ["none", "None"],
  ["fade", "Fade"],
  ["rise", "Rise"],
  ["pop", "Pop"],
  ["slide", "Slide"],
  ["typewriter", "Typewriter"],
  ["words", "Word by word"],
];

export function TextSections({ clips }: { clips: TextClip[] }) {
  const { show, save } = useClipEdit(clips);
  return (
    <>
      <Section title="Text">
        {clips.length === 1 && <Words clip={clips[0]!} />}
        <StyleFields
          styles={clips.map((c) => c.style)}
          onShow={(patch) => show(patch && ((clip) => ({ style: patch(clip.style) })))}
          onSave={(label, patch) => save(label, (clip) => ({ style: patch(clip.style) }))}
        />
      </Section>
      <Section title="Animation">
        <ChoiceRow
          label="In"
          value={shared(clips, (c) => c.animateIn)}
          options={ANIMATIONS}
          onSave={(animateIn) => save("Animate in", () => ({ animateIn }))}
        />
        <ChoiceRow
          label="Out"
          value={shared(clips, (c) => c.animateOut)}
          options={ANIMATIONS}
          onSave={(animateOut) => save("Animate out", () => ({ animateOut }))}
        />
      </Section>
    </>
  );
}

/** Shows every letter as it is typed and saves once, on leaving the field. */
function Words({ clip }: { clip: TextClip }) {
  const { show, save } = useClipEdit([clip]);
  const editor = useEditorStore();
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Textarea
      aria-label="Text"
      className="max-h-48"
      maxLength={2000}
      value={typed ?? clip.text}
      onChange={(event) => {
        const text = event.target.value;
        setTyped(text);
        // An empty clip is not allowed, so the last letter stays on screen until more is typed.
        if (text.trim()) show(() => ({ text }));
      }}
      onBlur={() => {
        if (typed === null) return;
        setTyped(null);
        if (typed.trim()) save("Change text", () => ({ text: typed }));
        else editor.getState().preview(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        setTyped(null);
        editor.getState().preview(null);
      }}
    />
  );
}
