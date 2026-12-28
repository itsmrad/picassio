import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History as HistoryIcon } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { Input } from "../ui/input.tsx";
import { Popover } from "../ui/popover.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { Tabs } from "../ui/tabs.tsx";
import { toast } from "../ui/toast.tsx";
import { historyRows } from "./history-rows.ts";

/** What was changed, and saved versions to go back to. */
export function History() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"changes" | "versions">("changes");
  const show = (next: typeof tab) => {
    setTab(next);
    setOpen(true);
  };
  useActions([
    { label: "Show changes", group: "History", run: () => show("changes") },
    { label: "Show versions", group: "History", run: () => show("versions") },
  ]);
  return (
    <Popover
      label="History"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button look="quiet" aria-label="History" className="max-md:w-11 max-md:px-0">
          <HistoryIcon aria-hidden className="md:hidden" />
          <span className="max-md:hidden">History</span>
        </Button>
      }
      className="w-85 p-0!"
    >
      <Tabs
        label="History"
        value={tab}
        onChange={setTab}
        className="h-96!"
        tabs={[
          { value: "changes", label: "Changes", content: <Changes /> },
          { value: "versions", label: "Versions", content: <Versions /> },
        ]}
      />
    </Popover>
  );
}

function Changes() {
  const id = useEditor((s) => s.projectId);
  const revision = useEditor((s) => s.revision);
  const undo = useEditor((s) => s.undo);
  const history = useInfiniteQuery({
    queryKey: ["changes", id],
    queryFn: ({ pageParam: before }) =>
      read(api.projects[":id"].history.$get({ param: { id }, query: { before } })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => {
      const oldest = page.at(-1)?.revision ?? 1;
      return oldest > 1 ? String(oldest) : undefined;
    },
  });
  const { refetch } = history;
  // An edit can also change older rows, such as an undo.
  useEffect(() => {
    if (revision) void refetch();
  }, [refetch, revision]);
  const rows = historyRows(history.data?.pages.flat() ?? []);
  if (history.error && !history.isFetchNextPageError)
    return (
      <EmptyState
        isError
        title="The history did not load"
        hint={history.error.message}
        action={<Button onClick={() => history.refetch()}>Try again</Button>}
      />
    );
  if (history.data && !rows.length && !history.hasNextPage) {
    return (
      <EmptyState title="No changes yet" hint="Everything you or the agent edits is listed here." />
    );
  }
  return (
    <>
      <ul className="px-2 pb-2">
        {rows.map((row) => (
          <li key={row.key} className="flex min-h-9 items-center gap-2 rounded-control px-2 py-1">
            <div className={cx("min-w-0 flex-1", row.undone && "text-text-2")}>
              <p className={cx("truncate", row.undone && "line-through")}>
                {row.label}
                {row.count > 1 &&
                  (row.byAgent ? ` and ${row.count - 1} more` : ` (${row.count} times)`)}
              </p>
              <p className="truncate text-sm text-text-2">
                {row.person && (row.byAgent ? `Agent of ${row.person}, ` : `${row.person}, `)}
                {row.byAgent && !row.person && "Agent, "}
                {ago(row.createdAt)}
                {row.undone && ", undone"}
              </p>
            </div>
            {row.groupId && !row.undone && (
              <Button
                size="sm"
                aria-label={`Undo ${row.count === 1 ? "this" : "these"}: ${row.label}`}
                onClick={() => void undo(row.groupId!)}
              >
                Undo {row.count === 1 ? "this" : "these"}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {history.isFetchNextPageError && (
        <p role="alert" className="px-4 pb-2 text-danger text-sm">
          {history.error?.message}
        </p>
      )}
      {history.hasNextPage && (
        <Button
          size="sm"
          className="mx-4 mb-3"
          busy={history.isFetchingNextPage}
          onClick={() => history.fetchNextPage()}
        >
          Show older changes
        </Button>
      )}
    </>
  );
}

function Versions() {
  const id = useEditor((s) => s.projectId);
  const catchUp = useEditor((s) => s.catchUp);
  const saving = useEditor((s) => s.status !== "saved");
  const queries = useQueryClient();
  const [name, setName] = useState("");
  const [told, setTold] = useState("");
  const key = ["versions", id];
  const versions = useQuery({
    queryKey: key,
    queryFn: () => read(api.projects[":id"].versions.$get({ param: { id } })),
    staleTime: 0,
  });
  const complain = (error: Error) => toast(error.message, { kind: "error" });
  const save = useMutation({
    mutationFn: (json: { name: string }) =>
      read(api.projects[":id"].versions.$post({ param: { id }, json })),
    onSuccess: (_, saved) => {
      // Another name may have been typed while this one was being saved.
      setName((typed) => (typed.trim() === saved.name ? "" : typed));
      setTold(`Saved "${saved.name}".`);
      void queries.invalidateQueries({ queryKey: key });
    },
    onError: complain,
  });
  const restore = useMutation({
    mutationFn: async (version: { id: string; name: string }) => {
      const param = { id, versionId: version.id };
      const { effects } = await read(
        api.projects[":id"].versions[":versionId"].restore.$post({ param, json: {} }),
      );
      await catchUp();
      setTold(
        effects.length
          ? `Back to "${version.name}". Undo brings back what you had.`
          : `Nothing changed. The project is the same as "${version.name}".`,
      );
    },
    onError: complain,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) save.mutate({ name: name.trim() });
  };

  return (
    <>
      <form onSubmit={submit} className="flex gap-2 px-4 pt-1 pb-3">
        <Input
          aria-label="Version name"
          placeholder="Name this version"
          maxLength={200}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" busy={save.isPending} disabled={!name.trim() || saving}>
          Save
        </Button>
      </form>
      {/* Not a toast, which would take the Escape that closes this panel. */}
      <p role="status" className={told ? "px-4 pb-2 text-sm text-text-2" : "sr-only"}>
        {told}
      </p>
      {versions.error && (
        <EmptyState
          isError
          title="The versions did not load"
          hint={versions.error.message}
          action={<Button onClick={() => versions.refetch()}>Try again</Button>}
        />
      )}
      {versions.data?.length === 0 && (
        <EmptyState
          title="No versions yet"
          hint="Save one before a big change. You can come back to it at any time."
        />
      )}
      <ul className="px-2 pb-2">
        {versions.data?.map((version) => (
          <li
            key={version.id}
            className="flex min-h-9 items-center gap-2 rounded-control px-2 py-1"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate">{version.name}</p>
              <p className="text-sm text-text-2">
                {version.auto && "Saved for you, "}
                {ago(version.createdAt)}
              </p>
            </div>
            <Button
              size="sm"
              busy={restore.isPending}
              disabled={saving}
              aria-label={`Restore ${version.name}`}
              onClick={() => restore.mutate(version)}
            >
              Restore
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
