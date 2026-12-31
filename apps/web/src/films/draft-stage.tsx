import { useQueryClient } from "@tanstack/react-query";
import { Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openTab } from "../dock/open.ts";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { useOptions } from "../preview/options.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { useShortcut } from "../ui/shortcuts.ts";
import { Spinner } from "../ui/spinner.tsx";
import { closeDraft, draftsOf, openShot, showShot, useDraft, watchFilm } from "./draft.ts";
import { DraftPlayer } from "./draft-player.ts";
import { addressOf, type Film, filmShot, type Shot, useFilms } from "./use-films.ts";

type Shown = { film: Film; shot: Shot };

/** The draft that is open, or null when the timeline's picture is to be seen. */
export function useOpenDraft(): Shown | null {
  const films = useFilms();
  return openShot(
    films,
    useDraft((s) => s.open),
  );
}

/** Over the timeline's picture. */
export function DraftStage({ film, shot }: Shown) {
  const editor = useEditorStore();
  const projectId = useEditor((s) => s.projectId);
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<DraftPlayer | null>(null);
  const { isPlaying, isLoading, problem } = useDraft();
  const latest = useRef({ film, shot });
  latest.current = { film, shot };
  const next = shotBeside(film, shot, 1);

  useEffect(() => {
    playback.getState().pause();
    player.current = new DraftPlayer(box.current!, () => {
      const { film, shot } = latest.current;
      const after = shotBeside(film, shot, 1);
      const { open } = useDraft.getState();
      if (open && !open.isAlone && after)
        showShot({ ...open, shotId: after.id }, { isPlaying: true });
      else useDraft.setState({ isPlaying: false });
    });
    // Whoever turns to the timeline wants to see it.
    const stop = [
      playback.subscribe((s) => s.timeMs, closeDraft),
      playback.subscribe((s) => s.playing, closeDraft),
      editor.subscribe(({ selection, doc }, before) => {
        if (selection === before.selection || !selection.length) return;
        const chosen = doc.tracks.flatMap(({ clips }) => clips).find((c) => c.id === selection[0]);
        const { takes } = latest.current.shot;
        if (!chosen || !("assetId" in chosen)) return closeDraft();
        if (!takes.some(({ assetId }) => assetId === chosen.assetId)) closeDraft();
      }),
    ];
    return () => {
      for (const end of stop) end();
      player.current!.close();
      closeDraft();
    };
  }, [editor]);

  const { id: shotId, hash } = shot;
  useEffect(() => {
    const at = { projectId, filmId: film.id };
    const { atS } = useDraft.getState();
    useDraft.setState({ isLoading: true, problem: null });
    const isPlaying = () => useDraft.getState().isPlaying;
    const open = () => addressOf({ ...at, shotId });
    let isOver = false;
    void player.current!.show(shot, open, atS, isPlaying).then((problem) => {
      if (isOver) return;
      useDraft.setState({ isLoading: false, problem });
      if (next && !problem && !useDraft.getState().open?.isAlone)
        player.current!.prepare(next, () => addressOf({ ...at, shotId: next.id }));
    });
    return () => {
      isOver = true;
    };
  }, [projectId, film.id, shotId, hash]);
  useEffect(() => {
    if (isPlaying) player.current!.play();
    else player.current!.pause();
  }, [isPlaying]);

  return (
    <div
      role="img"
      aria-label={`Draft of shot ${film.shots.indexOf(shot) + 1}`}
      data-testid="draft"
      className="absolute inset-0 overflow-hidden bg-black"
    >
      {/* The page may not take the keyboard. */}
      <div ref={box} inert className="pointer-events-none absolute inset-0" />
      {isLoading && (
        <div role="status" aria-label="Loading the draft" className="absolute top-2 right-2">
          <Spinner />
        </div>
      )}
      {problem && (
        <p className="absolute inset-x-2 bottom-2 rounded-control bg-bg-2 px-3 py-2 text-center text-sm text-text-1">
          {problem}
        </p>
      )}
    </div>
  );
}

const shotBeside = ({ shots }: Film, shot: Shot, step: 1 | -1) => {
  const playable = shots.filter(({ canPlay }) => canPlay);
  return playable[playable.indexOf(shot) + step];
};

/** In place of the timeline's buttons while a draft is open. */
export function DraftBar({ film, shot }: Shown) {
  const { isPlaying, open } = useDraft();
  const isViewer = useEditor((s) => s.role === "viewer");
  const toggle = () => useDraft.setState({ isPlaying: !isPlaying });
  useShortcut("space", isPlaying ? "Pause the draft" : "Play the draft", toggle);
  useShortcut("escape", "Close the draft", closeDraft);
  const go = (to: Shot) => () =>
    showShot({ filmId: film.id, shotId: to.id, isAlone: false }, { isPlaying });
  const [before, after] = [shotBeside(film, shot, -1), shotBeside(film, shot, 1)];
  return (
    <div
      role="toolbar"
      aria-label="Draft"
      className="grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 bg-bg-1 px-3 touch:h-11 touch:gap-0 touch:pr-0"
    >
      <p className="truncate text-sm">
        Draft
        <span className="ml-2 text-text-3 tabular-nums">
          Shot {film.shots.indexOf(shot) + 1} of {film.shots.length}
        </span>
      </p>
      <div className="flex items-center gap-1 touch:gap-0">
        <IconButton
          label="Shot before"
          off={before ? undefined : "This is the first shot"}
          onClick={before && go(before)}
        >
          <SkipBack />
        </IconButton>
        <IconButton label={isPlaying ? "Pause" : "Play"} shortcut="space" onClick={toggle}>
          {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </IconButton>
        <IconButton
          label="Next shot"
          off={after ? undefined : "This is the last shot"}
          onClick={after && go(after)}
        >
          <SkipForward />
        </IconButton>
      </div>
      <div className="flex items-center justify-end gap-1 touch:gap-0">
        {!isViewer && !open?.isAlone && (
          <Button
            look="quiet"
            size="sm"
            onClick={() => {
              useDraft.setState({ isPlaying: false });
              openTab("inspect");
            }}
          >
            Change
          </Button>
        )}
        {!isViewer && !open?.isAlone && <FilmAll film={film} />}
        <IconButton label="Close the draft" shortcut="escape" onClick={closeDraft}>
          <X />
        </IconButton>
      </div>
    </div>
  );
}

function FilmAll({ film }: { film: Film }) {
  const editor = useEditorStore();
  const queries = useQueryClient();
  const projectId = useEditor((s) => s.projectId);
  const [busy, setBusy] = useState(false);
  const drafts = draftsOf(film);
  const waiting = drafts.filter(({ takes }) => !takes.some(({ isNow }) => isNow));
  if (drafts.length < 2) return null;
  const start = async () => {
    setBusy(true);
    try {
      for (const { id } of waiting)
        await filmShot(queries, { projectId, filmId: film.id, shotId: id });
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
    setBusy(false);
  };
  return (
    <Button size="sm" busy={busy || !waiting.length} onClick={start}>
      {waiting.length > 1
        ? `Film ${waiting.length} shots`
        : waiting.length
          ? "Film 1 shot"
          : "Filming"}
    </Button>
  );
}

/** Says that there is a draft. In the middle while the timeline is empty, or else in a corner. */
export function DraftOffer({ films, isEmpty }: { films: Film[]; isEmpty: boolean }) {
  const refused = useDraft((s) => s.refused);
  // Another note is in the corner while one track is heard alone.
  const isBelow = useOptions((s) => !!s.solo);
  const film = films.find((one) => draftsOf(one).length);
  if (!film) return null;
  const drafts = draftsOf(film);
  const key = drafts.map(({ hash }) => hash).join();
  const watch = (
    <Button size="sm" look={isEmpty ? "primary" : "secondary"} onClick={() => watchFilm(film)}>
      Watch the draft
    </Button>
  );
  if (isEmpty)
    return (
      <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 p-4">
        <p className="rounded-control bg-bg-2 px-3 py-2 text-center text-balance text-sm text-text-1">
          {film.name} is ready to watch before it is filmed.
        </p>
        {watch}
      </div>
    );
  if (key === refused) return null;
  const count = drafts.length === 1 ? "1 shot is" : `${drafts.length} shots are`;
  return (
    <div
      className={cx(
        "absolute left-2 flex max-w-[90%] items-center gap-2 rounded-control bg-bg-2 p-1 pl-2 text-sm text-text-1",
        isBelow ? "top-11" : "top-2",
      )}
    >
      <span className="truncate">{count} not filmed yet</span>
      {watch}
      <IconButton size="sm" label="Hide" onClick={() => useDraft.setState({ refused: key })}>
        <X />
      </IconButton>
    </div>
  );
}
