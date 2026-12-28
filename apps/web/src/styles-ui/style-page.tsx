import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { ApiError } from "../lib/api.ts";
import { Page } from "../pages/page.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { toast } from "../ui/toast.tsx";
import { ApplyDialog } from "./apply-dialog.tsx";
import { FieldRow } from "./field-row.tsx";
import { SECTIONS } from "./fields.ts";
import { CaptionSample, CutStrip, shapeOf, styleStrip } from "./samples.tsx";
import {
  type Change,
  changeStyle,
  createStyle,
  draftOf,
  isSaved,
  removeStyle,
  type Saved,
  type Style,
  useAnalyses,
  useFieldList,
  usePresets,
  useStyle,
} from "./server.ts";
import { Videos } from "./videos.tsx";

export function StylePage({ id }: { id: string }) {
  const [, go] = useLocation();
  const saved = useStyle(id);
  const presets = usePresets();
  const { onSaved, madeHere } = useSaving(id);
  const { error, refetch, data } = isSaved(id) ? saved : presets;
  const style = isSaved(id) ? saved.data : draftOf(id, presets.data);
  if (!style && (error || data)) {
    const missing = !error || (error instanceof ApiError && error.status === 404);
    return (
      <Page>
        <EmptyState
          className="py-24"
          title={missing ? "This style does not exist" : "The style did not open"}
          hint={missing ? "It may have been deleted." : error.message}
          action={
            missing ? (
              <Button onClick={() => go("/styles")}>All styles</Button>
            ) : (
              <Button onClick={() => refetch()}>Try again</Button>
            )
          }
        />
      </Page>
    );
  }
  if (!style) return <Page>{null}</Page>;
  // Saving changes the id. The page stays, with its uploads and what is being typed.
  return <Profile key={madeHere ? "made here" : id} style={style} onSaved={onSaved} />;
}

/** Looking at a style that is not saved keeps nothing. Its first change or use saves it. */
function useSaving(id: string) {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const presets = usePresets();
  const made = useRef<string | null>(isSaved(id) ? null : id);
  const saving = useRef<Promise<string | null> | null>(null);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const onSaved: Saved = async (work) => {
    if (isSaved(id)) return work(id);
    while (saving.current) {
      const first = await saving.current;
      if (first) return work(first);
    }
    let end!: (id: string | null) => void;
    saving.current = new Promise((done) => {
      end = done;
    });
    const { name, preset } = draftOf(id, presets.data)!;
    let style: Awaited<ReturnType<typeof createStyle>> | undefined;
    try {
      style = await createStyle({ name, ...(preset && { preset }) });
      const result = await work(style.id);
      made.current = style.id;
      queries.setQueryData<Style>(["style", style.id], { ...style, examples: [] });
      // Unless another page was opened meanwhile, which can be one for another new style.
      if (open.current && location.pathname === `/styles/${id}`)
        go(`/styles/${style.id}`, { replace: true });
      end(style.id);
      return result;
    } catch (error) {
      // An empty style would be left behind.
      if (style) await removeStyle(style.id).catch(() => {});
      saving.current = null;
      end(null);
      throw error;
    } finally {
      void queries.invalidateQueries({ queryKey: ["styles"] });
    }
  };
  return { onSaved, madeHere: made.current === id };
}

function Profile({ style, onSaved }: { style: Style; onSaved: Saved }) {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const analyses = useAnalyses(style);
  const [removing, setRemoving] = useState(false);
  const [applying, setApplying] = useState(false);
  const change = useMutation({
    mutationFn: (what: Change) => onSaved((id) => changeStyle(id, what)),
    onSuccess(saved) {
      const key = ["style", saved.id];
      queries.setQueryData<Style>(key, (old) => old && { ...old, ...saved });
      void queries.invalidateQueries({ queryKey: ["styles"] });
    },
    onError: (error) => toast(error.message, { kind: "error" }),
  });
  const remove = useMutation({
    mutationFn: () => removeStyle(style.id),
    onSuccess: () => {
      void queries.invalidateQueries({ queryKey: ["styles"] });
      go("/styles");
    },
    onError: (error) => toast(error.message, { kind: "error" }),
  });

  return (
    <Page>
      <h1 className="sr-only">{style.name}</h1>
      <div className="flex flex-col gap-8">
        <header className="-my-1 -ml-1.5 touch:-mt-2 flex items-center justify-end gap-2 max-md:flex-wrap">
          <IconButton label="All styles" onClick={() => go("/styles")}>
            <ArrowLeft aria-hidden />
          </IconButton>
          <Input
            key={style.name}
            size="lg"
            aria-label="Name of this style"
            defaultValue={style.name}
            maxLength={120}
            className="-ml-2 flex-1 bg-transparent font-semibold text-xl max-md:basis-3/4"
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = style.name;
              else if (name !== style.name) change.mutate({ name });
            }}
          />
          {isSaved(style.id) && (
            <Button look="quiet" onClick={() => setRemoving(true)}>
              Delete
            </Button>
          )}
          {Object.keys(style.values).length > 0 && (
            <Button look="primary" onClick={() => setApplying(true)}>
              Use on a project
            </Button>
          )}
        </header>
        <Videos style={style} analyses={analyses} onSaved={onSaved} />
        <Measured style={style} analyses={analyses} onChange={(what) => change.mutate(what)} />
      </div>
      <ApplyDialog
        style={style}
        open={applying}
        onClose={() => setApplying(false)}
        onSaved={onSaved}
      />
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Delete "${style.name}"?`}
        description="Projects that were edited in this style stay as they are. This cannot be undone."
        footer={
          <>
            <Button onClick={() => setRemoving(false)}>Cancel</Button>
            <Button look="danger" busy={remove.isPending} onClick={() => remove.mutate()}>
              Delete style
            </Button>
          </>
        }
      />
    </Page>
  );
}

/** Everything that is known about the style, as things to look at and to change. */
function Measured({
  style,
  analyses,
  onChange,
}: {
  style: Style;
  analyses: Parameters<typeof FieldRow>[0]["analyses"];
  onChange(change: Change): void;
}) {
  const { data: fields = [] } = useFieldList();
  const { values } = style;
  // Beside a wide picture there is no room for the values.
  const [width, height] = shapeOf(values);
  const stacked = width >= height;
  const known = fields.filter((f) => f.key in values);
  if (!known.length) return null;
  return (
    <>
      {SECTIONS.map(({ title, starts }) => {
        const rows = known.filter((f) => starts.includes(f.key.split(".")[0]!));
        if (!rows.length) return null;
        return (
          <section key={title} aria-label={title}>
            <h2 className="mb-2 font-semibold text-lg">{title}</h2>
            {title === "Pace and cuts" && "pace.shotMs" in values && (
              <div className="mb-2 flex flex-col gap-1">
                <CutStrip shots={styleStrip(values)} label="Thirty seconds in this style" />
                <span className="text-sm text-text-2">Thirty seconds in this style</span>
              </div>
            )}
            <div
              className={cx("flex items-start gap-6 max-md:flex-col", stacked && "flex-col gap-3")}
            >
              {title === "Captions" && <CaptionSample values={values} />}
              <ul className="w-full min-w-0 flex-1 divide-y divide-line">
                {rows.map((field) => (
                  <FieldRow
                    key={field.key}
                    field={field}
                    style={style}
                    analyses={analyses}
                    onSet={(value) => onChange({ chosen: { [field.key]: value } })}
                    onRelease={() => onChange({ release: [field.key] })}
                  />
                ))}
              </ul>
            </div>
          </section>
        );
      })}
    </>
  );
}
