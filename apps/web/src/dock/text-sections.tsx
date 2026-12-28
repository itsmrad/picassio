import type { ClipOf, TextAnimation } from "@picassio/core";
import { useEffect, useRef } from "react";
import { Textarea } from "../ui/textarea.tsx";
import { ChoiceRow, Section, shared, useClipEdit, useTyping } from "./fields.tsx";
import { useDock } from "./open.ts";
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
  const { typed, setTyped, end } = useTyping((text) =>
    text.trim() ? save("Change text", () => ({ text })) : show(null),
  );
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (useDock.getState().typing !== clip.id) return;
    useDock.setState({ typing: null });
    field.current!.select();
  }, [clip.id]);
  return (
    <Textarea
      ref={field}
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
      onBlur={end}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        setTyped(null);
        show(null);
      }}
    />
  );
}
