import { Download } from "lucide-react";
import { useEffect, useRef } from "react";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Progress } from "../ui/progress.tsx";
import { describe, isMoving } from "./settings.ts";
import { attempt, ShareLink } from "./share-link.tsx";
import { download, type Export, isActive, useExports, useIsDeleted } from "./use-exports.ts";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** `startedId` is the export that was just started here. */
export function ExportList(props: { projectId: string; startedId: string | null }) {
  const { projectId, startedId } = props;
  const { data: exports, error, refetch } = useExports(projectId);
  if (error)
    return (
      <p className="mt-4 text-sm text-text-2">
        Your exports did not load. {error.message}{" "}
        <Button size="sm" onClick={() => refetch()}>
          Try again
        </Button>
      </p>
    );
  if (!exports?.length) return null;
  return (
    <section aria-label="Exports" className="mt-4 border-line border-t pt-3">
      <h3 className="mb-2 font-semibold text-sm">Exports</h3>
      <ul className="flex flex-col gap-3">
        {exports.map((item) => (
          <Item key={item.id} item={item} justStarted={item.id === startedId} />
        ))}
      </ul>
    </section>
  );
}

function Item({ item, justStarted }: { item: Export; justStarted: boolean }) {
  const { id, settings, status, progress, message, error, assetId } = item;
  const name = describe(settings);
  const made = when.format(new Date(item.createdAt));
  const which = `${name}, ${made}`;
  const param = { id };
  const projectId = useEditor((s) => s.projectId);
  const title = useEditor((s) => s.name);
  const isOwner = useEditor((s) => s.role === "owner");
  const deleted = useIsDeleted(projectId, assetId);
  const file = status === "succeeded" && !deleted ? assetId : null;
  const row = useRef<HTMLLIElement>(null);
  // On a phone the list is below what fits, so what was just started would not be seen.
  useEffect(() => {
    if (justStarted && matchMedia("(width < 40rem)").matches) {
      row.current?.scrollIntoView({ block: "nearest" });
    }
  }, [justStarted]);
  return (
    <li ref={row} className="flex flex-col gap-1.5">
      <div className="flex min-h-6 items-center gap-2">
        <p className="min-w-0 flex-1 truncate">
          {name}
          <span className="ml-2 text-sm text-text-3">{made}</span>
        </p>
        {isActive(item) && (
          <Button
            size="sm"
            look="quiet"
            aria-label={`Cancel ${which}`}
            onClick={() => attempt(() => read(api.jobs[":id"].cancel.$post({ param })))}
          >
            Cancel
          </Button>
        )}
        {(status === "failed" || status === "cancelled") && (
          <Button
            size="sm"
            aria-label={`Try again: ${which}`}
            onClick={() => attempt(() => read(api.jobs[":id"].retry.$post({ param })))}
          >
            Try again
          </Button>
        )}
        {file && (
          <Button size="sm" aria-label={`Download ${which}`} onClick={() => download(file)}>
            <Download /> Download
          </Button>
        )}
      </div>
      {isActive(item) && (
        <>
          <Progress value={progress} label={`Exporting ${name}`} />
          <p className="text-sm text-text-2">
            {message ?? "Waiting to start"}
            {message?.endsWith(".") ? " " : ", "}
            {Math.round(progress * 100)}%
          </p>
        </>
      )}
      {status === "failed" && <p className="text-danger text-sm">{error}</p>}
      {status === "cancelled" && <p className="text-sm text-text-3">Cancelled</p>}
      {deleted && <p className="text-sm text-text-3">Deleted</p>}
      {file && isMoving(settings.format) && (
        <ShareLink
          shares={{ assetId: file, title }}
          which={which}
          allows="watch"
          isOwner={isOwner}
          takesComments={settings.format !== "gif"}
        />
      )}
    </li>
  );
}
