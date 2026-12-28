import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "lucide-react";
import { useState } from "react";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { Switch } from "../ui/switch.tsx";
import { toast } from "../ui/toast.tsx";

export const attempt = async (task: () => Promise<unknown>) => {
  try {
    await task();
  } catch (error) {
    toast((error as Error).message, { kind: "error" });
  }
};

interface Props {
  /** What the link opens. */
  shares: { assetId: string; title: string } | { styleId: string };
  /** Its name, for screen readers. */
  which: string;
  /** What anyone who has the link can do. */
  allows: string;
  /** Only a video can have them. */
  takesComments?: boolean;
  /** Only the owner of a project makes, changes, and ends the links to its videos. */
  isOwner?: boolean;
}

/** A public link that works until the person stops sharing. */
export function ShareLink({ shares, which, allows, takesComments, isOwner = true }: Props) {
  const queries = useQueryClient();
  const [told, setTold] = useState("");
  const query = "styleId" in shares ? shares : { assetId: shares.assetId };
  const queryKey = ["share", query];
  const {
    data: share,
    error,
    refetch,
  } = useQuery({ queryKey, queryFn: () => read(api.shares.$get({ query })) });
  const copy = async ({ url, hidden }: { url: string; hidden: boolean }, warning = "") => {
    try {
      await navigator.clipboard.writeText(url);
      const all = hidden ? "" : `Anyone who has it can ${allows}.`;
      setTold(`Link copied. ${warning || all}`.trim());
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
  if (error && share === undefined)
    return (
      <p role="alert" className="text-sm text-text-2">
        The link did not load. {error.message}{" "}
        <Button size="sm" onClick={() => refetch()}>
          Try again
        </Button>
      </p>
    );
  if (share === undefined) return null;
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
              const made = await read(api.shares.$post({ json: shares }));
              await copy(made);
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
        <Button aria-label={`Copy the link to ${which}`} onClick={() => copy(share)}>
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
      {share.hidden && (
        <p className="text-danger text-sm">
          Somebody reported this video. Nobody can watch it unless the owner of this server allows
          it.
        </p>
      )}
      {isOwner && takesComments && "assetId" in shares && (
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
                const json = { assetId: shares.assetId, title: share.title, comments };
                const made = await read(api.shares.$post({ json }));
                queries.setQueryData(queryKey, made);
                if (comments && made.url !== share.url) {
                  await copy(made, "Send this one: the old link only plays the video.");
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
