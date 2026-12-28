import { Ellipsis, GripVertical } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "wouter";
import { projectDownloads } from "../export/project-downloads.ts";
import { length } from "../lib/format.ts";
import { Frame, NameInput } from "../pages/project-parts.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Dialog } from "../ui/dialog.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Menu, type MenuEntry } from "../ui/menu.tsx";
import { type Place, useEpisodeDrag } from "./drag-episode.ts";
import {
  type Episode,
  type Move,
  moved,
  nameOf,
  placeOf,
  type Series,
  seasonsOf,
  useMoveEpisode,
  useSeriesActions,
} from "./server.ts";

interface Props {
  projectId: string;
  series: Series;
  role: "owner" | "editor" | "viewer";
  /** The episode that was just made, whose name is asked for at once. */
  naming: string | null;
  onNamed(): void;
}

/** The episodes of one series, season by season. */
export function EpisodeList({ projectId, series, role, naming, onNamed }: Props) {
  const { episodes } = series;
  const { mutate } = useMoveEpisode(projectId, series.id);
  const [told, setTold] = useState("");
  // In another season the row is a new one, and the focus would stay behind with the old one.
  const justMoved = useRef<string | null>(null);
  useLayoutEffect(() => {
    const row = justMoved.current && document.getElementById(justMoved.current);
    justMoved.current = null;
    if (row && document.activeElement === document.body) row.querySelector("button")?.focus();
  }, [episodes]);
  const move = (to: Move) => {
    const after = moved(episodes, to);
    const now = after.find((one) => one.id === to.episode.id)!;
    const isSame = after.every((one, i) => one.id === episodes[i]?.id);
    if (isSame && now.season === to.episode.season) return;
    justMoved.current = to.episode.id;
    mutate(to);
    setTold(`${nameOf(now)} is now ${placeOf(now, after)}.`);
  };
  const { list, drag, start } = useEpisodeDrag(move);
  const seasons = seasonsOf(episodes);

  return (
    <div ref={list} className="grid grid-cols-1 gap-4">
      <p role="status" className="sr-only">
        {told}
      </p>
      {seasons.map(({ season, episodes: its }, at) => (
        <div key={season} data-season={season}>
          {(seasons.length > 1 || season > 1) && (
            <h3 className="mb-1 font-medium text-text-2">Season {season}</h3>
          )}
          <ol
            aria-label={`${series.name}, season ${season}`}
            className="divide-y divide-line border-line border-y"
          >
            {its.map((episode, i) => {
              const above = seasons[at - 1]?.season;
              const below = seasons[at + 1]?.season;
              const steps = {
                up: i
                  ? { season, before: its[i - 1]!.id }
                  : above !== undefined && { season: above, before: null },
                down:
                  i < its.length - 1
                    ? { season, before: its[i + 2]?.id ?? null }
                    : below !== undefined && {
                        season: below,
                        before: seasons[at + 1]!.episodes[0]!.id,
                      },
              };
              const last = its.at(-1)!.id === episode.id;
              return (
                <EpisodeRow
                  key={episode.id}
                  {...{ episode, role, steps }}
                  otherSeasons={seasons.map((one) => one.season).filter((one) => one !== season)}
                  naming={naming === episode.id}
                  onNamed={onNamed}
                  onMove={(place) => move({ episode, ...place })}
                  onGrab={start(episode)}
                  isMoving={drag?.id === episode.id}
                  line={
                    drag?.place.season !== season
                      ? null
                      : drag.place.before === episode.id
                        ? "above"
                        : last && drag.place.before === null
                          ? "below"
                          : null
                  }
                />
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}

interface RowProps {
  episode: Episode;
  role: Props["role"];
  /** Where one step up and one step down lead, if anywhere. */
  steps: { up: Place | false; down: Place | false };
  otherSeasons: number[];
  naming: boolean;
  onNamed(): void;
  onMove(place: Place): void;
  onGrab(event: PointerEvent<HTMLElement>): void;
  isMoving: boolean;
  /** Where the episode in the hand would go. */
  line: "above" | "below" | null;
}

function EpisodeRow(props: RowProps) {
  const { episode, role, steps, otherSeasons, naming, onNamed, onMove, onGrab } = props;
  const actions = useSeriesActions();
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const options = useRef<HTMLButtonElement>(null);
  const { id, episodeNo, durationMs } = episode;
  const name = nameOf(episode);
  const href = `/project/${id}`;
  const mayEdit = role !== "viewer";
  const step = (label: string, to: Place | false): MenuEntry => ({
    label,
    disabled: !to,
    onSelect: () => to && onMove(to),
  });
  const items: MenuEntry[] = [
    mayEdit && { label: "Rename", movesFocus: true, onSelect: () => setRenaming(true) },
    mayEdit && step("Move up", steps.up),
    mayEdit && step("Move down", steps.down),
    // Not a menu inside the menu: on a phone there is no room beside it.
    ...(mayEdit
      ? otherSeasons.map((season) => step(`Move to season ${season}`, { season, before: null }))
      : []),
    mayEdit && "separator",
    ...projectDownloads({ id, name }),
    role === "owner" && "separator",
    role === "owner" && { label: "Move to bin", danger: true, onSelect: () => setRemoving(true) },
  ];
  const byKey = (event: KeyboardEvent) => {
    const to = event.key === "ArrowUp" ? steps.up : event.key === "ArrowDown" && steps.down;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    if (to) onMove(to);
  };
  return (
    <li
      id={id}
      data-episode={id}
      className={cx(
        "relative flex items-center gap-2 py-1.5 sm:gap-3",
        props.isMoving && "opacity-45",
        props.line &&
          "before:absolute before:inset-x-0 before:z-1 before:h-0.5 before:bg-mark before:content-['']",
        props.line === "above" && "before:-top-px",
        props.line === "below" && "before:-bottom-px",
      )}
    >
      {mayEdit && (
        <button
          type="button"
          aria-label={`Move ${name}`}
          aria-description="Press the up and down arrow keys, or drag."
          onKeyDown={byKey}
          onPointerDown={onGrab}
          className="grid size-7 shrink-0 cursor-grab touch-none place-items-center rounded-control text-text-3 hover:bg-bg-3 hover:text-text-1 active:cursor-grabbing touch:-mr-2 touch:h-11 touch:w-8"
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
      )}
      <span className="w-6 shrink-0 text-right text-text-2 tabular-nums">
        <span className="sr-only">Episode </span>
        {episodeNo}
      </span>
      <Link
        href={href}
        tabIndex={-1}
        aria-hidden
        className="grid h-14 w-14 shrink-0 sm:w-20 place-items-center overflow-hidden rounded-control bg-bg-0 p-1 hover:bg-bg-3"
      >
        <Frame project={episode} height={48} />
      </Link>
      <div className="min-w-0 flex-1">
        {renaming || naming ? (
          <NameInput
            name={name}
            label="Episode name"
            onDone={(next, byKey) => {
              // The field goes first, so that losing the focus does not end it again.
              flushSync(() => {
                setRenaming(false);
                onNamed();
              });
              if (byKey) options.current?.focus();
              if (next) void actions.renameEpisode(episode, next);
            }}
          />
        ) : (
          <Link href={href} title={name} className="block py-1 font-medium touch:py-3">
            <span className="line-clamp-2 sm:line-clamp-1">{name}</span>
          </Link>
        )}
      </div>
      <span className="shrink-0 text-sm text-text-2 tabular-nums">
        {durationMs > 0 ? (
          <>
            <span className="sr-only">Length </span>
            {length(durationMs)}
          </>
        ) : (
          "Empty"
        )}
      </span>
      <Menu align="end" items={() => items}>
        <button
          ref={options}
          type="button"
          aria-label={`Options for ${name}`}
          className="grid size-7 shrink-0 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1 data-[state=open]:bg-bg-3 touch:size-11"
        >
          <Ellipsis aria-hidden className="size-4" />
        </button>
      </Menu>
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Move "${name}" to the bin?`}
        description="You can bring it back from the bin for 7 days."
        footer={
          <>
            <Button onClick={() => setRemoving(false)}>Cancel</Button>
            <Button
              look="danger"
              onClick={async () => {
                setRemoving(false);
                // Its row, and with it the button that opened this, is gone.
                if (await actions.removeEpisode(episode)) focusHeading();
              }}
            >
              Move to bin
            </Button>
          </>
        }
      />
    </li>
  );
}
