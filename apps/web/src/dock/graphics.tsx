import { snapToFrame } from "@picassio/core";
import { type GraphicSpec, type GraphicTemplate, TEMPLATES, THEMES } from "@picassio/graphics";
import { themeOf } from "@picassio/render";
import { useMemo, useState } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { labelOf } from "../lib/format.ts";
import { Select } from "../ui/select.tsx";
import { Row } from "./fields.tsx";
import { goesOver, startingContent } from "./graphic-content.ts";
import { GraphicPreview, settledMs } from "./graphic-preview.tsx";
import { placeClip } from "./place.ts";
import { showAdded } from "./show-added.ts";

export const THEME_OPTIONS = Object.values(THEMES).map((theme) => ({
  value: theme.name,
  label: labelOf(theme.name),
  hint: theme.goodFor,
}));

/** Nobody fills in the curves of a drawing. The assistant makes those. */
const FILLED_IN = Object.values(TEMPLATES).filter((template) => !template.pictured);

/** Templates for titles, numbers, lists, and more, in the project's shape and theme. */
export function Graphics({ onAdded }: { onAdded(): void }) {
  const editor = useEditorStore();
  const canvas = useEditor((s) => s.doc.canvas);
  const [theme, setTheme] = useState(() => themeOf(editor.getState().doc));
  // One at a time, also when the pointer is on one and the focus on another.
  const [playing, setPlaying] = useState<string | null>(null);

  const add = (template: GraphicTemplate, spec: GraphicSpec) => {
    const { doc, commit, select } = editor.getState();
    const durationMs = snapToFrame(template.idealMs(spec.content), doc.canvas);
    const { ops, clipId } = placeClip(
      doc,
      { type: "graphic", name: template.title, durationMs, graphic: { ...spec } },
      goesOver(template.id) ? "overlay" : "main",
      playback.getState().timeMs,
    );
    if (!commit(`Add ${template.title}`, ops)) return;
    select([clipId]);
    const added = ops.find((op) => op.type === "clip.add")!;
    showAdded(editor, clipId, snapToFrame(added.clip.startMs + settledMs(durationMs), doc.canvas));
    onAdded();
  };

  return (
    <div className="px-4 pt-1 pb-4">
      <Row label="Theme">
        <Select
          label="Theme"
          size="sm"
          className="w-full"
          value={typeof theme === "string" ? theme : null}
          placeholder={typeof theme === "string" ? undefined : theme.name}
          onChange={setTheme}
          options={THEME_OPTIONS}
        />
      </Row>
      <ul
        className={`mt-3 grid gap-x-2 gap-y-3 ${canvas.width < canvas.height ? "grid-cols-3" : "grid-cols-2"}`}
      >
        {FILLED_IN.map((template) => (
          <Card
            key={template.id}
            template={template}
            theme={theme}
            playing={playing === template.id}
            onPlay={setPlaying}
            onAdd={add}
          />
        ))}
      </ul>
    </div>
  );
}

function Card({
  template,
  theme,
  playing,
  onPlay,
  onAdd,
}: {
  template: GraphicTemplate;
  theme: GraphicSpec["theme"];
  playing: boolean;
  onPlay(id: string | null): void;
  onAdd(template: GraphicTemplate, spec: GraphicSpec): void;
}) {
  const canvas = useEditor((s) => s.doc.canvas);
  const spec = useMemo<GraphicSpec>(
    () => ({
      template: template.id,
      theme,
      content: startingContent(template.id),
    }),
    [template, theme],
  );
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-label={`Add ${template.title}`}
        title={template.useFor}
        className="block w-full rounded-clip text-left hover:outline hover:outline-line-control"
        onClick={() => onAdd(template, spec)}
        onPointerEnter={() => onPlay(template.id)}
        onPointerLeave={() => onPlay(null)}
        onFocus={() => onPlay(template.id)}
        onBlur={() => onPlay(null)}
      >
        <GraphicPreview
          spec={spec}
          durationMs={template.idealMs(spec.content)}
          canvas={canvas}
          playing={playing}
        />
      </button>
      <p className="mt-1 truncate text-sm">{template.title}</p>
    </li>
  );
}
