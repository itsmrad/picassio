import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { type Asset, applyStarted } from "./assets.ts";

export const fetchLink = (url: string, projectId: string | null = null) =>
  read(api.assets["from-link"].$post({ json: { url, projectId } }));

/** Gets one video from YouTube or Instagram. It is in the library at once, and arrives there. */
export function LinkForm({
  label,
  projectId = null,
  autoFocus,
  onAdded,
}: {
  label: string;
  projectId?: string | null;
  autoFocus?: boolean;
  onAdded(asset: Asset): void;
}) {
  const id = useId();
  const queries = useQueryClient();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const add = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { asset } = await fetchLink(link.trim(), projectId);
      applyStarted(queries, asset);
      onAdded(asset);
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(false);
  };
  return (
    <form
      noValidate
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="url"
          size="lg"
          placeholder="YouTube or Instagram"
          aria-describedby={`${id}-note`}
          autoFocus={autoFocus}
          value={link}
          onChange={(event) => setLink(event.target.value)}
        />
        <Button type="submit" size="lg" disabled={!link.trim()} busy={busy}>
          Get video
        </Button>
      </div>
      <p id={`${id}-note`} className="text-sm text-text-2">
        Use videos you own or may reuse.
      </p>
      {problem && (
        <p role="alert" className="text-danger">
          {problem}
        </p>
      )}
    </form>
  );
}
