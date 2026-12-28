import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { dollars } from "../chat/words.ts";
import { ago } from "../lib/format.ts";
import { DropToStart } from "../pages/drop-to-start.tsx";
import { Page } from "../pages/page.tsx";
import { uploadReference } from "../styles-ui/server.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { Progress } from "../ui/progress.tsx";
import { addVideo, useRecipeLimits, useRecreations } from "./server.ts";

export function RecreateStartPage() {
  const [, go] = useLocation();
  const limits = useRecipeLimits();
  const earlier = useRecreations();
  const [link, setLink] = useState("");
  const [adding, setAdding] = useState(false);
  const [upload, setUpload] = useState<{ name: string; sent: number; stop(): void } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const chooser = useRef<HTMLInputElement>(null);

  const open = async (from: () => Promise<Parameters<typeof addVideo>[0] | null>) => {
    if (adding || !limits.data) return;
    setAdding(true);
    setRefused(null);
    try {
      const video = await from();
      if (video) go(`/recreate/${(await addVideo(video)).id}`);
    } catch (error) {
      setRefused((error as Error).message);
    }
    setUpload(null);
    setAdding(false);
  };
  const addFile = ([file]: File[]) => {
    if (!file || adding || !limits.data) return;
    if (!file.type.startsWith("video/")) return setRefused("This is not a video. Choose one.");
    const stopping = new AbortController();
    const shown = (sent: number) =>
      setUpload({ name: file.name, sent, stop: () => stopping.abort() });
    shown(0);
    void open(async () => {
      const assetId = await uploadReference(file, shown, stopping.signal);
      return assetId ? { assetId } : null;
    });
  };

  return (
    <Page>
      <DropToStart onFiles={addFile} label="Drop the video you like" />
      <h1 tabIndex={-1} className="mb-1 font-semibold text-xl">
        Make a video like this one
      </h1>
      <p className="mb-6 max-w-140 text-text-2">
        Paste a YouTube or Instagram link, or upload a video. Check the characters, look and shots, then make your own.
      </p>
      <div className="flex max-w-140 flex-col gap-3">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void open(async () => ({ url: link.trim() }));
          }}
        >
          <Input
            size="lg"
            type="url"
            aria-label="Link to a video"
            placeholder="Paste a video link"
            value={link}
            onChange={(event) => setLink(event.target.value)}
          />
          <Button
            type="submit"
            size="lg"
            look="primary"
            disabled={!link.trim() || adding || !limits.data}
            busy={adding && !upload}
          >
            Look at it
          </Button>
        </form>
        {upload ? (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-3">
              <span className="flex-1 truncate">{upload.name}</span>
              <span className="text-sm text-text-2">
                Uploading {Math.round(upload.sent * 100)}%
              </span>
              <Button size="sm" onClick={upload.stop}>
                Stop
              </Button>
            </span>
            <Progress value={upload.sent} label={`Uploading ${upload.name}`} />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-text-2">or</span>
            <Button size="lg" disabled={adding || !limits.data} onClick={() => chooser.current?.click()}>
              <Upload aria-hidden /> Choose a video
            </Button>
            <span className="text-text-2 max-sm:hidden">or drop one here</span>
          </div>
        )}
        <input
          ref={chooser}
          type="file"
          accept="video/*"
          hidden
          aria-label="Video file"
          onChange={({ target }) => {
            addFile([...(target.files ?? [])]);
            target.value = "";
          }}
        />
        {refused && (
          <p role="alert" className="text-danger">
            {refused}
          </p>
        )}
        <p className="text-sm text-text-2">
          {limits.data ? `Looking at a video costs up to ${dollars(limits.data.mostUsd)}. Up to ${limits.data.longestMs.recipe / 60_000} minutes long. We delete our copy afterwards and keep one small picture of each shot.` : limits.error ? "The video limits did not load. Reload to try again." : "Getting the video limits…"}
        </p>
      </div>
      {earlier.error && <p role="alert">Your earlier videos did not load. <Button onClick={() => void earlier.refetch()}>Try again</Button></p>}
      {!!earlier.data?.length && (
        <section aria-labelledby="earlier" className="mt-10">
          <h2 id="earlier" className="mb-2 font-semibold text-lg">
            Go on with
          </h2>
          <ul className="-mx-2 flex flex-col divide-y divide-line">
            {earlier.data.map(({ id, name, updatedAt }) => (
              <li key={id}>
                <Link
                  href={`/recreate/${id}`}
                  className="flex touch:min-h-11 items-center justify-between gap-4 rounded-control px-2 py-2.5 hover:bg-bg-2"
                >
                  <span className="truncate font-medium">{name}</span>
                  <span className="shrink-0 text-sm text-text-2">{ago(updatedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
