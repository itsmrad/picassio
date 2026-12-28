import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { dollars } from "../chat/words.ts";
import { ago, length } from "../lib/format.ts";
import { DropToStart } from "../pages/drop-to-start.tsx";
import { Page } from "../pages/page.tsx";
import { KeyMessage } from "../settings/key-link.tsx";
import { uploadReference } from "../styles-ui/server.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { Progress } from "../ui/progress.tsx";
import { begin, useLimits, useMakesPictures, useReadingPrice, useStarted } from "./server.ts";

export function RecreateStartPage() {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const earlier = useStarted();
  const limits = useLimits();
  const makesPictures = useMakesPictures();
  const [file, setFile] = useState<{ file: File; durationMs?: number } | null>(null);
  const linkPrice = useReadingPrice();
  const filePrice = useReadingPrice(file ?? {});
  const problem = limits.error ?? linkPrice.error ?? filePrice.error;
  const [link, setLink] = useState("");
  const [adding, setAdding] = useState(false);
  const [upload, setUpload] = useState<{ name: string; sent: number; stop(): void } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const chooser = useRef<HTMLInputElement>(null);

  const open = async (from: () => Promise<Parameters<typeof begin>[0] | null>) => {
    if (adding || !limits.data) return;
    setAdding(true);
    setRefused(null);
    try {
      const video = await from();
      if (video) {
        const id = await begin(video);
        void queries.invalidateQueries({ queryKey: ["styles"] });
        go(`/recreate/${id}`);
      }
    } catch (error) {
      setRefused((error as Error).message);
    }
    setUpload(null);
    setAdding(false);
  };
  const choose = async ([file]: File[]) => {
    if (!file || adding) return;
    setRefused(null);
    if (!file.type.startsWith("video/")) return setRefused("This is not a video. Choose one.");
    const durationMs = await lengthOf(file);
    const longest = limits.data?.longestMs.recipe;
    if (longest && durationMs && durationMs > longest) {
      setFile(null);
      return setRefused(
        `This video is too long. Cut it to ${longest / 60_000} minutes or less, or choose another.`,
      );
    }
    setFile({ file, durationMs });
  };
  const send = (file: File) => {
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
      <DropToStart onFiles={(files) => void choose(files)} label="Drop the video you like" />
      <h1 tabIndex={-1} className="mb-1 font-semibold text-xl">
        Make a video like this one
      </h1>
      <p className="mb-6 max-w-140 text-text-2">
        Show us a video you like. We look at its characters, its look, and every shot. Then you make
        your own with the same feel.
      </p>
      <div className="flex max-w-140 flex-col gap-3">
        {makesPictures === false && (
          <p className="flex gap-2 rounded-dialog bg-bg-2 p-3 outline outline-line">
            <CircleAlert size={16} className="mt-0.5 flex-none text-danger" aria-hidden />
            <span>
              <KeyMessage>
                No service that makes pictures is connected. You can look at a video, but not make
                yours. Add a key in Settings first.
              </KeyMessage>
            </span>
          </p>
        )}
        <form
          className="flex gap-2 max-sm:flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void open(async () => ({ url: link.trim() }));
          }}
        >
          <Input
            size="lg"
            type="url"
            aria-label="Link to a video"
            placeholder="Paste a YouTube or Instagram link"
            value={link}
            onChange={(event) => setLink(event.target.value)}
          />
          <Button
            type="submit"
            size="lg"
            look="primary"
            // The price is always seen before money is spent.
            disabled={adding || !link.trim() || !limits.data || !linkPrice.data}
            busy={adding && !upload}
          >
            Look at it{linkPrice.data && `, ${linkPrice.data}`}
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
        ) : file ? (
          <div className="flex flex-col gap-2">
            <span className="truncate">
              {file.file.name}
              {file.durationMs && <span className="text-text-2">, {length(file.durationMs)}</span>}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button
                ref={(button) => button?.focus()}
                size="lg"
                look="primary"
                disabled={adding || !limits.data || !filePrice.data}
                onClick={() => send(file.file)}
              >
                Look at this video{filePrice.data && `, ${filePrice.data}`}
              </Button>
              <Button size="lg" disabled={adding} onClick={() => setFile(null)}>
                Take it out
              </Button>
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-text-2">or</span>
            <Button size="lg" disabled={adding} onClick={() => chooser.current?.click()}>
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
            void choose([...(target.files ?? [])]);
            target.value = "";
          }}
        />
        {refused && (
          <p role="alert" className="text-danger">
            {refused}
          </p>
        )}
        {limits.data && (
          <p className="text-sm text-text-2">
            Never more than {dollars(limits.data.mostUsd)}. Use a video of up to{" "}
            {limits.data.longestMs.recipe / 60_000} minutes. Our copy goes once we have looked at
            it, and one small picture of each shot stays.
          </p>
        )}
        {problem && (
          <p role="alert" className="flex items-center gap-2">
            The price did not load. {problem.message}
            <Button
              size="sm"
              onClick={() => {
                void limits.refetch();
                void linkPrice.refetch();
                void filePrice.refetch();
              }}
            >
              Try again
            </Button>
          </p>
        )}
      </div>
      {earlier.length > 0 && (
        <section aria-labelledby="earlier" className="mt-10">
          <h2 id="earlier" className="mb-2 font-semibold text-lg">
            Go on with
          </h2>
          <ul className="-mx-2 flex flex-col divide-y divide-line">
            {earlier.map(({ id, name, updatedAt }) => (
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

/** Read here, so that the price is known before the upload. Not every browser can read every file. */
function lengthOf(file: File): Promise<number | undefined> {
  const video = document.createElement("video");
  const src = URL.createObjectURL(file);
  return new Promise<number | undefined>((resolve) => {
    video.onloadedmetadata = () =>
      resolve(Number.isFinite(video.duration) ? Math.ceil(video.duration * 1000) : undefined);
    video.onerror = () => resolve(undefined);
    setTimeout(resolve, 5000);
    video.preload = "metadata";
    video.src = src;
  }).finally(() => URL.revokeObjectURL(src));
}
