import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Link } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { Progress } from "../ui/progress.tsx";
import { Switch } from "../ui/switch.tsx";
import { toast } from "../ui/toast.tsx";
import { describe, isMoving } from "./settings.ts";
import { download, type Export, isActive, useExports, useIsDeleted } from "./use-exports.ts";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const attempt = async (task: () => Promise<unknown>) => {
  try {
    await task();
  } catch (error) {
    toast((error as Error).message, { kind: "error" });
  }
};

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
        <Share assetId={file} which={which} takesComments={settings.format !== "gif"} />
      )}
    </li>
  );
}

interface ShareProps {
  assetId: string;
  which: string;
  takesComments: boolean;
}
/** A page anyone with the link can watch, until the person stops sharing. */
function Share({ assetId, which, takesComments }: ShareProps) {
  const queries = useQueryClient();
  const title = useEditor((s) => s.name);
  const isOwner = useEditor((s) => s.role === "owner");
  const [told, setTold] = useState("");
  const queryKey = ["share", assetId];
  const { data: share, isPending } = useQuery({
    queryKey,
    queryFn: () => read(api.shares.$get({ query: { assetId } })),
  });
  const copy = async (url: string, warning = "") => {
    try {
      await navigator.clipboard.writeText(url);
      setTold(`Link copied. ${warning || "Anyone who has it can watch."}`);
    } catch {
      setTold(`The link could not be copied. Select it and copy it yourself. ${warning}`.trim());
    }
  };
  // Not a toast, which would take the Escape that closes the dialog.
  const status = (
    <p role="status" className={told ? "text-sm text-text-2" : "sr-only"}>
      {told}
    </p>
  );
  if (isPending) return null;
  if (!share && !isOwner)
    return <p className="text-sm text-text-3">Ask the project's owner to make a public link.</p>;
  if (!share)
    return (
      <>
        <Button
          size="sm"
          className="self-start"
          // After "Stop sharing", which is gone.
          autoFocus={!!told}
          aria-label={`Create a public link to ${which}`}
          onClick={() =>
            attempt(async () => {
              const made = await read(api.shares.$post({ json: { assetId, title } }));
              await copy(made.url);
              queries.setQueryData(queryKey, made);
            })
          }
        >
          <Link /> Create a public link
        </Button>
        {status}
      </>
    );
  return (
    <>
      <div className="flex gap-2">
        <Input
          readOnly
          // Just made, by a button that is gone.
          autoFocus={!!told}
          aria-label={`Public link to ${which}`}
          className="min-w-0 flex-1 text-sm"
          value={share.url}
          onFocus={(event) => event.target.select()}
        />
        <Button aria-label={`Copy the link to ${which}`} onClick={() => copy(share.url)}>
          Copy
        </Button>
        {isOwner && (
          <Button
            look="quiet"
            aria-label={`Stop sharing ${which}`}
            onClick={() =>
              attempt(async () => {
                await read(api.shares[":id"].$delete({ param: { id: share.id } }));
                queries.setQueryData(queryKey, null);
                void queries.invalidateQueries({ queryKey: ["comments"] });
                setTold("Sharing stopped. The link no longer works.");
              })
            }
          >
            Stop sharing
          </Button>
        )}
      </div>
      {takesComments && (
        <>
          <Switch
            label={
              <>
                Viewers can comment<span className="sr-only"> on {which}</span>
              </>
            }
            checked={share.comments}
            onChange={(comments) =>
              attempt(async () => {
                const json = { assetId, title: share.title, comments };
                const made = await read(api.shares.$post({ json }));
                queries.setQueryData(queryKey, made);
                if (comments && made.url !== share.url) {
                  await copy(made.url, "Send this one: the old link only plays the video.");
                }
              })
            }
          />
          <p className="text-sm text-text-2">
            Their comments show on the timeline<span className="sm:hidden"> in a wider window</span>
            . They are deleted when you stop sharing.
          </p>
        </>
      )}
      {status}
    </>
  );
}
