import type { Clip } from "@picassio/core";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useMaking } from "../dock/asset-card.tsx";
import { type Asset, fileUrl, useAssets } from "../dock/assets.ts";
import { Section, useTyping } from "../dock/fields.tsx";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { ColorField } from "../ui/color-field.tsx";
import { cx } from "../ui/cx.ts";
import { Input } from "../ui/input.tsx";
import { Progress } from "../ui/progress.tsx";
import { closeDraft, showShot, useDraft } from "./draft.ts";
import { useOpenDraft } from "./draft-stage.tsx";
import {
  type Change,
  changeShot,
  type Film,
  filmShot,
  type Shot,
  type ShotAt,
  useFilms,
  useVersions,
} from "./use-films.ts";

/** More would bury the rest of the panel. */
const FIRST_WORDS = 8;

/** What to change in the shot of a film: the one whose clip is selected, or whose draft is open. */
export function ThisShot({ clip }: { clip?: Clip }) {
  const films = useFilms();
  const draft = useOpenDraft();
  const assetId = clip?.type === "video" ? clip.assetId : undefined;
  const [selected] = films.flatMap((film) =>
    film.shots
      .filter(({ takes }) => takes.some((take) => take.assetId === assetId))
      .map((shot) => ({ film, shot })),
  );
  const shown = clip ? selected : draft;
  return shown ? <OneShot key={shown.shot.id} {...shown} clip={clip} /> : null;
}

function OneShot({ film, shot, clip }: { film: Film; shot: Shot; clip?: Clip }) {
  const editor = useEditorStore();
  const queries = useQueryClient();
  const projectId = useEditor((s) => s.projectId);
  const show = useVersions();
  const { data: assets = [] } = useAssets(projectId);
  const [busy, setBusy] = useState<"change" | "film" | "version" | null>(null);
  const [isLong, setLong] = useState(false);
  const at: ShotAt = { projectId, filmId: film.id, shotId: shot.id };

  const attempt = async (what: NonNullable<typeof busy>, work: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await work();
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
    setBusy(null);
  };
  const change = (json: Change) =>
    attempt("change", async () => {
      await changeShot(queries, at, json);
      // Who watches the whole draft goes on from here.
      if (useDraft.getState().open?.shotId === shot.id) useDraft.setState({ isPlaying: false });
      else
        showShot(
          { filmId: film.id, shotId: shot.id, isAlone: true },
          { atS: momentOf(shot, clip) },
        );
    });
  const use = (assetId: string, label: string) =>
    attempt("version", async () => {
      // Closed first, so that the timeline's own picture shows it.
      closeDraft();
      await show(at, assetId, label, true);
    });

  const fileOf = (assetId: string) => assets.find(({ id }) => id === assetId);
  const now = shot.takes.find(({ isNow }) => isNow);
  const file = now && fileOf(now.assetId);
  const isFilming = shot.isDraft && file?.status === "processing";
  const onTimeline = shot.takes.find(({ isOnTimeline }) => isOnTimeline);
  const versions = shot.takes.filter(({ assetId }) => fileOf(assetId)?.status === "ready");
  const words = isLong ? shot.words : shot.words.slice(0, FIRST_WORDS);
  const groups = [
    { label: "Colours of the words", colours: shot.colours.filter(({ isOfWords }) => isOfWords) },
    {
      label: "Colours of the picture",
      colours: shot.colours.filter(({ isOfWords }) => !isOfWords),
    },
  ];

  return (
    <>
      <Section title={`This shot (${film.shots.indexOf(shot) + 1} of ${film.shots.length})`}>
        {shot.line && <p className="text-sm text-text-3">“{shot.line}”</p>}
        {!shot.canPlay ? (
          <p className="text-sm text-text-2">
            {shot.problem ??
              "This shot was changed in the chat. Ask there to look at it, then change it here."}
          </p>
        ) : (
          <>
            {words.length > 0 && <p className="text-sm text-text-2">Words</p>}
            {words.map(({ at, text }, i) => (
              <WordField
                key={at}
                label={`Words ${i + 1}`}
                text={text}
                onSave={(text) => void change({ words: [{ at, text }] })}
              />
            ))}
            {shot.words.length > words.length && (
              <Button
                size="sm"
                look="quiet"
                className="-ml-2 self-start"
                onClick={() => setLong(true)}
              >
                Show {shot.words.length - words.length} more
              </Button>
            )}
            {groups.map(
              ({ label, colours }) =>
                colours.length > 0 && (
                  <div key={label} className="mt-1">
                    <p className="mb-1 text-sm text-text-2">{label}</p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {colours.map(({ value }, i) => (
                        <ColorField
                          // By place, so that the field keeps the focus when its colour changes.
                          key={i}
                          label={`${label}, ${i + 1}`}
                          value={value}
                          onChange={(to) =>
                            to !== value && void change({ colours: [{ from: value, to }] })
                          }
                        />
                      ))}
                    </div>
                  </div>
                ),
            )}
            {!shot.words.length && !shot.colours.length && (
              <p className="text-sm text-text-2">
                It has no words or colours to change here. Ask in the chat for what you want.
              </p>
            )}
            {isFilming ? (
              <Filming asset={file} />
            ) : (
              shot.isDraft && (
                <div className="mt-2 flex items-center gap-2">
                  <Button
                    look="primary"
                    className="flex-1"
                    busy={busy === "film" || busy === "change"}
                    onClick={() => void attempt("film", () => filmShot(queries, at))}
                  >
                    Film this shot
                  </Button>
                  {onTimeline && (
                    <Button
                      look="quiet"
                      busy={busy === "version"}
                      onClick={() => void use(onTimeline.assetId, "Undo changes to a shot")}
                    >
                      Undo changes
                    </Button>
                  )}
                </div>
              )
            )}
          </>
        )}
      </Section>
      {versions.length > 1 && (
        <Section title="Versions of this shot">
          <ul className="grid grid-cols-4 gap-1.5">
            {versions.map(({ assetId, isOnTimeline }, i) => (
              <li key={assetId}>
                <Version
                  assetId={assetId}
                  hasPicture={!!fileOf(assetId)?.files.includes("thumb")}
                  name={`Version ${versions.length - i}`}
                  isUsed={isOnTimeline}
                  busy={busy === "version"}
                  onUse={() => void use(assetId, `Use version ${versions.length - i} of a shot`)}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/** What the timeline shows of the shot now, or else a moment when most of it is there. */
function momentOf({ durationMs }: Shot, clip?: Clip) {
  const { timeMs } = playback.getState();
  if (clip?.type === "video" && timeMs >= clip.startMs && timeMs < clip.startMs + clip.durationMs)
    return (timeMs - clip.startMs + clip.inMs) / 1000;
  return ((durationMs ?? 0) * 0.7) / 1000;
}

function WordField(props: { label: string; text: string; onSave(text: string): void }) {
  const { label, text, onSave } = props;
  const { typed, setTyped, end } = useTyping((next) => {
    const words = next.trim();
    if (words && words !== text) onSave(words);
  });
  return (
    <Input
      size="sm"
      aria-label={label}
      maxLength={300}
      value={typed ?? text}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={end}
      onKeyDown={(event) => {
        if (event.key === "Enter") end();
        if (event.key === "Escape") setTyped(null);
      }}
    />
  );
}

function Filming({ asset }: { asset: Asset }) {
  const job = useMaking(asset, "film.take", true);
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <p role="status" className="text-sm text-text-2">
        {job?.status === "queued" ? "Waiting to be filmed" : job?.message || "Filming"}
      </p>
      <Progress value={job?.progress ?? 0} label="Filming this shot" />
    </div>
  );
}

function Version(props: {
  assetId: string;
  hasPicture: boolean;
  name: string;
  isUsed: boolean;
  busy: boolean;
  onUse(): void;
}) {
  const { assetId, hasPicture, name, isUsed, busy, onUse } = props;
  return (
    <button
      type="button"
      aria-pressed={isUsed}
      aria-disabled={busy || undefined}
      onClick={isUsed || busy ? undefined : onUse}
      className="block w-full rounded-clip text-left"
    >
      <span
        className={cx(
          "relative block aspect-square overflow-hidden rounded-clip bg-bg-0",
          isUsed && "outline-2 outline-text-1 outline-offset-1",
        )}
      >
        {hasPicture && (
          <img
            src={fileUrl(assetId, "thumb")}
            alt=""
            className="absolute inset-0 size-full object-contain"
          />
        )}
      </span>
      <span className="mt-1 block truncate text-text-2 text-xs">{name}</span>
    </button>
  );
}
