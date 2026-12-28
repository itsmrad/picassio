import { type ClipOf, findClip, type OpInput, same } from "@picassio/core";
import {
  type GraphicSpec,
  lintGraphic,
  parseGraphic,
  readGraphic,
  TEMPLATES,
} from "@picassio/graphics";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Select } from "../ui/select.tsx";
import { ContentFields } from "./content-fields.tsx";
import { ChoiceRow, Row, Section, shared, useClipEdit, useEdits } from "./fields.tsx";
import {
  type Content,
  canLeaveOut,
  followRows,
  goesOver,
  peopleIn,
  readable,
  setAt,
  shapeOf,
  type Typed,
  withContent,
  withOrder,
} from "./graphic-content.ts";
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
      </Section>
    </>
  );
}

function OneGraphic({ clip }: { clip: GraphicClip }) {
  const { save } = useClipEdit([clip]);
  const { preview, commit, saved } = useEdits();
  // Each field waits here on its own, so one that is not accepted never holds back another.
  const [typed, setTyped] = useState<Typed>({});
  const content = Object.entries(typed).reduce(
    (all, [path, value]) => setAt(all, path, value),
    clip.graphic.content as Content,
  );
  // The last content the template accepted.
  const shown = readGraphic(clip.graphic);
  const checked = parseGraphic({ ...clip.graphic, content });

  /** Starts from what is saved now, which someone else may have changed. */
  const apply = (
    edit: (content: Content, graphic: Content) => Content,
    done: boolean,
    first: OpInput[] = [],
  ) => {
    const now = findClip(saved(), clip.id)?.clip;
    if (now?.type !== "graphic") return true;
    const graphic = withContent(now.graphic, edit(now.graphic.content as Content, now.graphic));
    if (!parseGraphic(graphic).ok) return false;
    if (same(graphic, now.graphic)) return true;
    const ops = [...first, { type: "clip.update" as const, clipId: clip.id, patch: { graphic } }];
    return done ? commit("Change graphic", ops) : preview(ops);
  };
  const change = (path: string, value: unknown, done: boolean, first?: OpInput[]) => {
    const accepted = apply((content) => setAt(content, path, value), done, first);
    setTyped((typed) => {
      // What was typed inside a value goes when the whole value changes.
      const others = Object.fromEntries(
        Object.entries(typed).filter(([p]) => p !== path && !p.startsWith(`${path}.`)),
      );
      return accepted && done ? others : { ...others, [path]: value };
    });
  };
  const leave = (path: string) => path in typed && change(path, typed[path], true);

  const leaveAll = useRef(() => {});
  leaveAll.current = () => Object.keys(typed).forEach(leave);
  useEffect(() => () => leaveAll.current(), []);

  // The dock says above that this version does not know it.
  if (!Object.hasOwn(TEMPLATES, clip.graphic.template as string)) return null;
  if (TEMPLATES[clip.graphic.template as string]!.pictured) {
    return (
      <Section title="Content">
        <p className="text-sm text-text-2">Ask the assistant in the chat to change this drawing.</p>
      </Section>
    );
  }

  return (
    <>
      <Section title="Content">
        {/* Quieter than the title of the section, like every other label here. */}
        <div className="grid gap-3 [&_:is(label,legend)]:font-normal [&_:is(label,legend)]:text-sm [&_:is(label,legend)]:text-text-2">
          <ContentFields
            shape={shapeOf(clip.graphic.template as string)}
            value={content}
            path="content"
            template={clip.graphic.template as string}
            people={peopleIn(content)}
            canLeaveOut={(path) => canLeaveOut(clip.graphic, path)}
            problems={checked.ok ? [] : checked.problems}
            onChange={change}
            onLeave={leave}
            onArrange={(path, order) => {
              // Safari can move the focus without telling the field, and its text would stay unsaved.
              leaveAll.current();
              const moved = apply((_, graphic) => withOrder(graphic, path, order), true);
              if (moved) setTyped((typed) => followRows(typed, path, order));
            }}
          />
        </div>
        {shown && <Advice spec={shown} durationMs={clip.durationMs} />}
      </Section>
      {shown && (
        <Layouts
          spec={shown}
          durationMs={clip.durationMs}
          onChoose={(variant) =>
            save("Change layout", (clip) => ({ graphic: { ...clip.graphic, variant } }))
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
    () =>
      lintGraphic(settled, { width, height, durationMs })
        // When each item arrives is set with the narration, and has no field here.
        .filter((problem) => !problem.startsWith("beats: ")),
    [settled, width, height, durationMs],
  );
  if (!problems.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm text-warn" aria-label="Advice">
      {problems.slice(0, 3).map((problem) => (
        <li key={problem}>{readable(problem, spec.template)}</li>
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
