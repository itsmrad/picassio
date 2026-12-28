import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import { ShareLink } from "../export/share-link.tsx";
import { ApiError } from "../lib/api.ts";
import { Page } from "../pages/page.tsx";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { toast } from "../ui/toast.tsx";
import { ApplyDialog } from "./apply-dialog.tsx";
import { FieldRow } from "./field-row.tsx";
import { Sections } from "./sections.tsx";
import {
  type Change,
  changeStyle,
  removeStyle,
  type Style,
  useAnalyses,
  useFieldList,
  useStyle,
} from "./server.ts";
import { Videos } from "./videos.tsx";

export function StylePage({ id }: { id: string }) {
  const [, go] = useLocation();
  const style = useStyle(id);
  if (style.error && !style.data) {
    const missing = style.error instanceof ApiError && style.error.status === 404;
    return (
      <Page>
        <EmptyState
          className="py-24"
          title={missing ? "This style does not exist" : "The style did not open"}
          hint={missing ? "It may have been deleted." : style.error.message}
          action={
            missing ? (
              <Button onClick={() => go("/styles")}>All styles</Button>
            ) : (
              <Button onClick={() => style.refetch()}>Try again</Button>
            )
          }
        />
      </Page>
    );
  }
  return style.data ? <Profile style={style.data} /> : <Page>{null}</Page>;
}

function Profile({ style }: { style: Style }) {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const analyses = useAnalyses(style);
  const [removing, setRemoving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [sharing, setSharing] = useState(false);
  const change = useMutation({
    mutationFn: (what: Change) => changeStyle(style.id, what),
    onSuccess(saved) {
      queries.setQueryData<Style>(["style", style.id], (old) => old && { ...old, ...saved });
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
          <Button look="quiet" onClick={() => setRemoving(true)}>
            Delete
          </Button>
          <Button onClick={() => setSharing(true)}>Share</Button>
          <Button look="primary" onClick={() => setApplying(true)}>
            Use on a project
          </Button>
        </header>
        <Videos style={style} analyses={analyses} />
        <Measured style={style} analyses={analyses} onChange={(what) => change.mutate(what)} />
      </div>
      <ApplyDialog style={style} open={applying} onClose={() => setApplying(false)} />
      <Dialog
        open={sharing}
        onClose={() => setSharing(false)}
        title="Share this style"
        description="Anyone with the link sees the name and values of this style, also after you change them, and can take a copy. Your videos and your own name are never shown. Copies stay when you stop sharing."
      >
        <div className="flex flex-col gap-2">
          <ShareLink
            shares={{ styleId: style.id }}
            which={style.name}
            allows="see and copy this style"
          />
        </div>
      </Dialog>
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
  return (
    <Sections
      values={style.values}
      fields={fields}
      row={(field) => (
        <FieldRow
          key={field.key}
          field={field}
          style={style}
          analyses={analyses}
          onSet={(value) => onChange({ chosen: { [field.key]: value } })}
          onRelease={() => onChange({ release: [field.key] })}
        />
      )}
    />
  );
}
