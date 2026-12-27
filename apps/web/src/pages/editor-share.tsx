import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { Select } from "../ui/select.tsx";
import { toast } from "../ui/toast.tsx";

export function Share() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button look="quiet" onClick={() => setOpen(true)}>
        Share
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Share a video"
        description="Anyone with the link can watch it. They cannot see your project."
      >
        <Exports />
      </Dialog>
    </>
  );
}

/** Links are to finished files, so that what people watch does not change while you edit. */
function Exports() {
  const projectId = useEditor((s) => s.projectId);
  const [chosen, setChosen] = useState<string | null>(null);
  const exports = useQuery({
    queryKey: ["exports", projectId],
    queryFn: async () => {
      const assets = await read(api.assets.$get({ query: { projectId, kind: "video" } }));
      return assets.filter((a) => a.source === "export" && a.status === "ready");
    },
    staleTime: 0,
  });
  if (exports.error) {
    return (
      <EmptyState
        title="Your exports did not load"
        hint={exports.error.message}
        action={<Button onClick={() => exports.refetch()}>Try again</Button>}
      />
    );
  }
  if (!exports.data) return <div className="h-24" />;
  const video = exports.data.find((a) => a.id === chosen) ?? exports.data[0];
  if (!video) {
    return (
      <EmptyState title="Export the video first" hint="Then come back here for a link to it." />
    );
  }
  return (
    <div className="grid gap-4">
      {exports.data.length > 1 && (
        <Field label="Which export">
          <Select
            label="Which export"
            value={video.id}
            onChange={setChosen}
            options={exports.data.map((a) => ({
              value: a.id,
              label: a.name,
              hint: ago(a.createdAt),
            }))}
          />
        </Field>
      )}
      <ShareLink key={video.id} assetId={video.id} />
    </div>
  );
}

function ShareLink({ assetId }: { assetId: string }) {
  const project = useEditor((s) => s.name);
  const queries = useQueryClient();
  const key = ["share", assetId];
  const [typed, setTyped] = useState<string | null>(null);
  const share = useQuery({
    queryKey: key,
    queryFn: () => read(api.shares.$get({ query: { assetId } })),
  });
  const complain = (error: Error) => toast(error.message, { kind: "error" });
  const title = typed ?? share.data?.title ?? project;
  const save = useMutation({
    mutationFn: () => read(api.shares.$post({ json: { assetId, title: title.trim() || project } })),
    onSuccess: (link) => {
      queries.setQueryData(key, link);
      setTyped(null);
    },
    onError: complain,
  });
  const stop = useMutation({
    mutationFn: (id: string) => read(api.shares[":id"].$delete({ param: { id } })),
    onSuccess: () => queries.setQueryData(key, null),
    onError: complain,
  });
  const link = share.data;
  const copy = async () => {
    await navigator.clipboard.writeText(link!.url);
    toast("Link copied.");
  };

  return (
    <>
      <Field label="Title" hint="Shown on the page with the video.">
        <Input value={title} maxLength={200} onChange={(event) => setTyped(event.target.value)} />
      </Field>
      {link && (
        <div className="flex gap-2">
          <Input
            readOnly
            aria-label="Link"
            value={link.url}
            onFocus={(event) => event.target.select()}
          />
          <Button look={typed === null ? "primary" : "secondary"} onClick={copy}>
            Copy link
          </Button>
        </div>
      )}
      <div className="flex justify-end gap-2">
        {link && (
          <Button look="danger" busy={stop.isPending} onClick={() => stop.mutate(link.id)}>
            Stop sharing
          </Button>
        )}
        {(!link || typed !== null) && (
          <Button
            look="primary"
            busy={save.isPending}
            disabled={share.isPending}
            onClick={() => save.mutate()}
          >
            {link ? "Save title" : "Create link"}
          </Button>
        )}
      </div>
    </>
  );
}
