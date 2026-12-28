import type { AssetKind } from "@picassio/core";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { Image, Pause, Play, Search } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { type ApiError, api, read } from "../lib/api.ts";
import { KeyMessage, providerName, useProviders } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { isFocusFree } from "../ui/keep-focus.ts";
import { type Option, Select } from "../ui/select.tsx";
import { applyStarted, useAssets } from "./assets.ts";
import { clock } from "./clock.ts";
import { useAddToTimeline } from "./library.tsx";
import { Listen } from "./listen.tsx";

type Item = InferResponseType<typeof api.stock.$get, 200>["items"][number];
type Source = Item["source"];

const KINDS: Option<AssetKind>[] = [
  { value: "image", label: "Pictures" },
  { value: "video", label: "Video" },
  { value: "audio", label: "Sound" },
];
/** Who has what. Only Openverse has sounds. */
const SOURCES: Record<AssetKind, Source[]> = {
  image: ["pexels", "pixabay", "openverse"],
  video: ["pexels", "pixabay"],
  audio: ["openverse"],
};
/** Openverse needs no key, so it is not among the providers. */
const nameOf = (id: Source) => (id === "openverse" ? "Openverse" : providerName(id));
const ANY = "any";
const LAST_PAGE = 20;

interface Asked {
  query: string;
  kind: AssetKind;
  source: Source | typeof ANY;
}
const NOTHING: Asked = { query: "", kind: "image", source: ANY };
/** Kept while another tab is open. */
const useAsked = create(() => NOTHING);
export const forgetStock = () => useAsked.setState(NOTHING);

/** Without a source, the server asks the first one that this person can use. */
function useFound({ query, kind, source }: Asked) {
  const providers = useProviders();
  // Another key can open another source, or answer where an old one was refused.
  const keys = providers.data
    ?.filter((p) => SOURCES.image.some((id) => id === p.id))
    .map((p) => p.saved?.updatedAt ?? p.shared);
  return useInfiniteQuery({
    queryKey: ["stock", query.toLowerCase(), kind, source, keys],
    enabled: query !== "" && !providers.isPending,
    initialPageParam: { page: 1, source: source === ANY ? undefined : source },
    queryFn: ({ pageParam: { page, source } }) =>
      read(api.stock.$get({ query: { query, kind, page: String(page), source } })),
    getNextPageParam: (last, _, { page }) =>
      last.more && page < LAST_PAGE ? { page: page + 1, source: last.source } : null,
    // Every search counts at its source.
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** Free pictures, clips and sounds made by others. */
export function Stock() {
  const asked = useAsked();
  const { query, kind, source } = asked;
  const { data, error, isFetching, hasNextPage, fetchNextPage, refetch } = useFound(asked);
  const items = data?.pages.flatMap((page) => page.items);
  const list = useRef<HTMLUListElement>(null);
  /** How many there were when more were asked for. */
  const before = useRef<number>(undefined);
  const more = useRef<HTMLButtonElement>(null);
  const pages = data?.pages.length;
  // The button moves away or is gone, so the first new one takes the focus, unless the person went on.
  useEffect(() => {
    if (before.current === undefined) return;
    const { children, lastElementChild } = list.current ?? {};
    const next = children?.[before.current] ?? lastElementChild;
    before.current = undefined;
    if (isFocusFree() || document.activeElement === more.current) next?.querySelector("a")?.focus();
  }, [pages]);

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    before.current = undefined;
    const typed = String(new FormData(event.currentTarget).get("query")).trim();
    if (typed === query && error) return void refetch();
    useAsked.setState({ query: typed });
  };

  return (
    <div className="flex h-full flex-col">
      <form onSubmit={search} className="flex flex-col gap-2 px-4 pb-3">
        <div className="flex gap-2">
          <Input
            type="search"
            name="query"
            aria-label="Search stock media"
            placeholder="Search stock media"
            maxLength={200}
            defaultValue={query}
          />
          <Button type="submit" busy={isFetching}>
            {!isFetching && <Search />} Search
          </Button>
        </div>
        <div className="flex gap-2">
          <Select
            label="Kind of stock media"
            size="sm"
            className="flex-1"
            value={kind}
            onChange={(kind: AssetKind) => useAsked.setState({ kind, source: ANY })}
            options={KINDS}
          />
          {SOURCES[kind].length > 1 && (
            <Select
              label="Where to search"
              size="sm"
              className="flex-1"
              value={source}
              onChange={(source: Asked["source"]) => useAsked.setState({ source })}
              options={[
                { value: ANY, label: "Any source" },
                ...SOURCES[kind].map((id) => ({ value: id, label: nameOf(id) })),
              ]}
            />
          )}
        </div>
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {items?.length ? (
          <>
            <p role="status" className="sr-only">
              {items.length} found
            </p>
            {kind === "audio" ? (
              <ul ref={list} className="flex flex-col gap-3">
                {items.map((item) => (
                  <Sound key={item.id} item={item} />
                ))}
              </ul>
            ) : (
              <ul ref={list} className="grid grid-cols-2 gap-x-2 gap-y-4">
                {items.map((item) => (
                  <Card key={item.id} item={item} />
                ))}
              </ul>
            )}
            {error && (
              <p role="alert" className="mt-3 text-danger text-sm">
                <KeyMessage>{error.message}</KeyMessage>
              </p>
            )}
            {hasNextPage && (
              <Button
                ref={more}
                className="mt-4 w-full"
                busy={isFetching}
                onClick={() => {
                  before.current = items.length;
                  void fetchNextPage();
                }}
              >
                {error ? "Try again" : "Show more"}
              </Button>
            )}
          </>
        ) : error ? (
          <div role="alert" className="h-full">
            <EmptyState
              className="h-full"
              title={
                (error as ApiError).code === "no_key"
                  ? "A free key is needed"
                  : "The search did not work"
              }
              hint={<KeyMessage>{error.message}</KeyMessage>}
            />
          </div>
        ) : items ? (
          <EmptyState
            className="h-full"
            title="Nothing found"
            hint="Try another word, in English if you can."
          />
        ) : (
          !isFetching && (
            <EmptyState
              className="h-full"
              title="Free to use in any video"
              hint={
                kind === "video"
                  ? "Search clips from Pexels and Pixabay."
                  : kind === "audio"
                    ? "Search sounds from Openverse."
                    : "Search pictures from Pexels, Pixabay and Openverse."
              }
            />
          )
        )}
      </div>
    </div>
  );
}

const linkLook = "underline-offset-2 hover:underline";

/** Every source asks for this next to each result. */
function Credit({ item }: { item: Item }) {
  const from = [item.author, nameOf(item.source)].filter(Boolean).join(", ");
  return (
    <div className="text-text-2 text-xs">
      <a
        href={item.sourceUrl}
        target="_blank"
        rel="noreferrer"
        title={from}
        className={`block truncate ${linkLook}`}
      >
        {from}
        <span className="sr-only"> (opens a new tab)</span>
      </a>
      <p className="truncate">
        {item.licenseUrl ? (
          <a href={item.licenseUrl} target="_blank" rel="noreferrer" className={linkLook}>
            {item.license}
            <span className="sr-only"> (opens a new tab)</span>
          </a>
        ) : (
          item.license
        )}
        {item.license.startsWith("CC BY") && ", name the author"}
      </p>
    </div>
  );
}

/** First copies it into the person's media, then puts it on the timeline. */
function useTake(item: Item) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  const projectId = useEditor((s) => s.projectId);
  const { data: assets } = useAssets(projectId);
  const addToTimeline = useAddToTimeline();
  const [asking, setAsking] = useState(false);
  const { source, kind, id } = item;
  // The newest one, so one that failed counts only until it is tried again.
  const asset = assets?.find(
    ({ attribution: from, ...a }) =>
      // Not one with a cleaned voice, which keeps the credit.
      a.source === "stock" && a.kind === kind && from?.source === source && from.id === id,
  );

  const copy = async () => {
    setAsking(true);
    try {
      applyStarted(queries, await read(api.stock.$post({ json: { source, kind, id, projectId } })));
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
    setAsking(false);
  };
  const ready = asset?.status === "ready";
  const failed = asset?.status === "failed";
  const what = ready ? "Add to timeline" : failed ? "Try again" : "Add to media";
  return {
    problem: failed && (asset.error ?? "This file could not be used. Choose another one."),
    button: (
      <Button
        size="sm"
        className="w-full"
        busy={asking || !assets || (!!asset && !ready && !failed)}
        aria-label={`${what}: ${item.title}`}
        onClick={ready ? () => addToTimeline(asset) : copy}
      >
        {what}
      </Button>
    ),
  };
}

const Problem = ({ children }: { children: string | false }) =>
  children && <p className="text-danger text-xs">{children}</p>;

function Card({ item }: { item: Item }) {
  const { button, problem } = useTake(item);
  return (
    <li className="flex min-w-0 flex-col gap-1">
      <div className="relative grid aspect-video place-items-center overflow-hidden rounded-clip bg-bg-0">
        {item.thumbUrl ? (
          <img
            src={item.thumbUrl}
            alt=""
            loading="lazy"
            draggable={false}
            className="absolute inset-0 h-full w-full object-contain"
          />
        ) : (
          <Image aria-hidden className="size-5 text-text-3" />
        )}
        {item.kind === "video" && item.previewUrl && (
          <Watch name={item.title} src={item.previewUrl} />
        )}
        {!!item.durationMs && (
          <span className="absolute right-1 bottom-1 rounded-clip bg-bg-1 px-1 text-xs tabular-nums">
            {clock(item.durationMs)}
          </span>
        )}
      </div>
      <p className="truncate text-sm" title={item.title}>
        {item.title}
      </p>
      <Credit item={item} />
      <Problem>{problem}</Problem>
      <div className="mt-auto pt-0.5">{button}</div>
    </li>
  );
}

/** Plays a small copy over the picture, without sound. */
function Watch({ name, src }: { name: string; src: string }) {
  const editor = useEditorStore();
  const [on, setOn] = useState(false);
  return (
    <>
      {on && (
        <video
          autoPlay
          muted
          loop
          playsInline
          src={src}
          className="absolute inset-0 h-full w-full bg-bg-0 object-contain"
          onError={() => {
            setOn(false);
            editor.getState().say(`${name} did not load. Try again.`, "error");
          }}
        />
      )}
      <span className="absolute bottom-1 left-1">
        <IconButton
          size="sm"
          className="bg-bg-1"
          label={on ? `Stop ${name}` : `Watch ${name}`}
          onClick={() => setOn(!on)}
        >
          {on ? <Pause /> : <Play />}
        </IconButton>
      </span>
    </>
  );
}

function Sound({ item }: { item: Item }) {
  const { button, problem } = useTake(item);
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_112px] items-center gap-2">
      {item.previewUrl ? <Listen name={item.title} src={item.previewUrl} /> : <span />}
      <div className="min-w-0">
        <p className="flex gap-2 text-sm">
          <span className="truncate" title={item.title}>
            {item.title}
          </span>
          {!!item.durationMs && (
            <span className="text-text-3 tabular-nums">{clock(item.durationMs)}</span>
          )}
        </p>
        <Credit item={item} />
        <Problem>{problem}</Problem>
      </div>
      {button}
    </li>
  );
}
