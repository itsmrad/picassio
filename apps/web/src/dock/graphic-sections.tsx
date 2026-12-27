import type { ClipOf } from "@picassio/core";
import {
  type GraphicSpec,
  lintGraphic,
  parseGraphic,
  readGraphic,
  TEMPLATES,
} from "@picassio/graphics";
import { useDeferredValue, useMemo, useState } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { Select } from "../ui/select.tsx";
import { ContentFields } from "./content-fields.tsx";
import { ChoiceRow, Row, Section, shared, Toggle, useClipEdit } from "./fields.tsx";
import { type Content, goesOver, readable, shapeOf, withContent } from "./graphic-content.ts";
import { GraphicPreview } from "./graphic-preview.tsx";
import { THEME_OPTIONS } from "./graphics.tsx";

type GraphicClip = ClipOf<"graphic">;

const GROUNDS = [
  ["base", "Theme colour"],
  ["alt", "Second colour"],
  ["accent", "Accent colour"],
  ["none", "See-through"],
] as const;

export function GraphicSections({ clips }: { clips: GraphicClip[] }) {
  const { save } = useClipEdit(clips);
  const theme = shared(clips, (c) => c.graphic.theme);
  const ground = shared(
    clips,
    (c) => c.graphic.ground ?? (goesOver(String(c.graphic.template)) ? "none" : "base"),
  );
  const [only] = clips;
  const change = (label: string, patch: Partial<GraphicSpec>) =>
    save(label, (clip) => ({ graphic: { ...clip.graphic, ...patch } }));
  return (
    <>
      {clips.length === 1 && only && <OneGraphic clip={only} />}
      <Section title="Look">
        <Row label="Theme">
          <Select
            label="Theme"
            size="sm"
            className="w-full"
            value={typeof theme === "string" ? theme : null}
            placeholder={theme ? (theme as { name: string }).name : "Mixed"}
            onChange={(theme) => change("Change theme", { theme })}
            options={THEME_OPTIONS}
          />
        </Row>
        <ChoiceRow
          label="Background"
          value={ground as GraphicSpec["ground"] & string}
          options={GROUNDS}
          onSave={(ground) => change("Change background", { ground })}
        />
        <Toggle
          label="Leave room for captions"
          value={shared(clips, (c) => c.graphic.captions === true)}
          onSave={(captions) => change("Leave room for captions", { captions })}
        />
      </Section>
    </>
  );
}

function OneGraphic({ clip }: { clip: GraphicClip }) {
  const editor = useEditorStore();
  const { show, save } = useClipEdit([clip]);
  // Holds what is typed while the template does not accept it yet.
  const [draft, setDraft] = useState<Content | null>(null);
  const content = draft ?? (clip.graphic.content as Content);
  // The last content the template accepted.
  const shown = readGraphic(clip.graphic);
  const checked = useMemo(
    () => parseGraphic({ ...clip.graphic, content }),
    [clip.graphic, content],
  );
  if (!Object.hasOwn(TEMPLATES, clip.graphic.template as string)) {
    return (
      <Section title="Content">
        <p className="text-sm text-text-2">
          This graphic was made with a newer version. Reload the page to edit it.
        </p>
      </Section>
    );
  }

  const change = (next: Content, done: boolean) => {
    const graphic = withContent(clip.graphic, next);
    const { ok } = parseGraphic(graphic);
    setDraft(ok && done ? null : next);
    if (ok && done) save("Change graphic", () => ({ graphic }));
    else if (ok) show(() => ({ graphic }));
    else if (done) editor.getState().preview(null);
  };

  return (
    <>
      <Section title="Content">
        <div className="grid gap-3">
          <ContentFields
            shape={shapeOf(clip.graphic.template as string)}
            value={content}
            path="content"
            problems={checked.ok ? [] : checked.problems}
            onChange={(next, done) => change(next as Content, done)}
            onLeave={() => draft && change(draft, true)}
          />
        </div>
        {shown && <Advice spec={shown} durationMs={clip.durationMs} />}
      </Section>
      {shown && (
        <Layouts
          spec={shown}
          durationMs={clip.durationMs}
          onChoose={(variant) =>
            save("Change layout", () => ({ graphic: { ...clip.graphic, variant } }))
          }
        />
      )}
    </>
  );
}

/** What a viewer would trip over, such as text that is too long to read. */
function Advice({ spec, durationMs }: { spec: GraphicSpec; durationMs: number }) {
  const { width, height } = useEditor((s) => s.doc.canvas);
  const settled = useDeferredValue(spec);
  const problems = useMemo(
    () => lintGraphic(settled, { width, height, durationMs }),
    [settled, width, height, durationMs],
  );
  if (!problems.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm text-warn" aria-label="Advice">
      {problems.slice(0, 3).map((problem) => (
        <li key={problem}>{readable(problem)}</li>
      ))}
    </ul>
  );
}

function Layouts({
  spec,
  durationMs,
  onChoose,
}: {
  spec: GraphicSpec;
  durationMs: number;
  onChoose(variant: string): void;
}) {
  const settled = useDeferredValue(spec);
  const variants = Object.entries(TEMPLATES[spec.template]!.variants);
  if (variants.length < 2) return null;
  return (
    <Section title="Layout">
      <div className="grid grid-cols-3 gap-2">
        {variants.map(([variant, description]) => (
          <Layout
            key={variant}
            spec={settled}
            variant={variant}
            description={description}
            durationMs={durationMs}
            onChoose={onChoose}
          />
        ))}
      </div>
    </Section>
  );
}

function Layout({
  spec,
  variant,
  description,
  durationMs,
  onChoose,
}: {
  spec: GraphicSpec;
  variant: string;
  description: string;
  durationMs: number;
  onChoose(variant: string): void;
}) {
  const canvas = useEditor((s) => s.doc.canvas);
  const [playing, setPlaying] = useState(false);
  const shown = useMemo(() => ({ ...spec, variant }), [spec, variant]);
  return (
    <button
      type="button"
      aria-label={description}
      title={description}
      aria-pressed={spec.variant === variant}
      className="rounded-clip outline-offset-1 hover:outline hover:outline-line-control aria-pressed:outline-2 aria-pressed:outline-primary"
      onClick={() => onChoose(variant)}
      onPointerEnter={() => setPlaying(true)}
      onPointerLeave={() => setPlaying(false)}
    >
      <GraphicPreview spec={shown} durationMs={durationMs} canvas={canvas} playing={playing} />
    </button>
  );
}
