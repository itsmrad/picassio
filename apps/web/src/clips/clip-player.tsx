import type { ProjectDoc } from "@picassio/core";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAssets } from "../dock/assets.ts";
import { playback, usePlayback } from "../editor/playback.ts";
import { createEditor, type Editor } from "../editor/store.ts";
import { startAfresh, useStatus } from "../preview/options.ts";
import { Player } from "../preview/player.ts";
import { Spinner } from "../ui/spinner.tsx";

export type ClipProject = Parameters<typeof createEditor>[0];

/** Late enough that the first words are on the picture. */
const PICTURE_MS = 700;
const PICTURE_WIDTH = 480;

/**
 * A picture of each clip as it will look, framed and with its captions. One after the other with
 * one player, so the long video is opened once and only a few of its frames are read.
 */
export function usePictures(projects: ClipProject[], complete: boolean) {
  const [pictures, setPictures] = useState<ReadonlyMap<string, string>>(new Map());
  const latest = useRef(projects);
  latest.current = projects;
  const which = complete ? projects.map((p) => `${p.id}:${p.revision}`).join() : "";
  useEffect(() => {
    const [first] = latest.current;
    if (!which || !first) return;
    const player = new Player(createEditor(first), document.createElement("canvas"));
    player.know({ isPending: false });
    const urls: string[] = [];
    let gone = false;
    void (async () => {
      for (const { id, doc } of latest.current) {
        const picture = await draw(player, doc).catch(() => null);
        if (gone) return;
        // Without it, the picture from the filmstrip stays.
        if (!picture) continue;
        const url = URL.createObjectURL(picture);
        urls.push(url);
        setPictures((all) => new Map(all).set(id, url));
      }
      player.close();
    })();
    return () => {
      gone = true;
      player.close();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [which]);
  return pictures;
}

async function draw(player: Player, doc: ProjectDoc): Promise<Blob | null> {
  const still = await player.stillAt(doc, PICTURE_MS);
  if (!still) return null;
  const small = new OffscreenCanvas(
    PICTURE_WIDTH,
    Math.round((PICTURE_WIDTH * still.height) / still.width),
  );
  small.getContext("2d")!.drawImage(still, 0, 0, small.width, small.height);
  return small.convertToBlob({ type: "image/jpeg", quality: 0.85 });
}

/** Plays a clip's project in its card. Only one of these is on a page. */
export function ClipPlayer({ editor, title }: { editor: Editor; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<Player | null>(null);
  const playing = usePlayback((s) => s.playing);
  const waiting = useStatus((s) => s.waiting);
  const problem = useStatus((s) => s.problem);
  const { projectId, doc } = editor.getState();
  const { data, isPending } = useAssets(projectId);
  useEffect(() => {
    const target = canvas.current!;
    startAfresh();
    const opened = new Player(editor, target);
    player.current = opened;
    const { width, height } = editor.getState().doc.canvas;
    const sharp = Math.min(width, Math.round(target.clientWidth * devicePixelRatio));
    opened.resize(sharp, Math.round((sharp * height) / width));
    return () => {
      playback.getState().pause();
      opened.close();
    };
  }, [editor]);
  useEffect(() => player.current!.know({ data, isPending }), [data, isPending]);
  return (
    <button
      type="button"
      aria-label={`${playing ? "Pause" : "Play"} ${title}`}
      onClick={() => playback.getState().toggle()}
      className="group absolute inset-0"
    >
      <canvas
        ref={canvas}
        // Letters take their shape from the page's language, which a browser that translates changes.
        lang="en"
        aria-hidden
        style={{ aspectRatio: doc.canvas.width / doc.canvas.height }}
        className="block w-full"
      />
      <span className="absolute inset-0 grid place-items-center">
        {waiting ? (
          <Badge>
            <Spinner className="size-5 animate-spin" />
          </Badge>
        ) : (
          <Badge hidden={playing}>
            {playing ? <Pause aria-hidden className="size-5" /> : <PlayMark />}
          </Badge>
        )}
      </span>
      {problem && (
        <span
          role="alert"
          className="absolute inset-x-0 bottom-0 bg-black/80 p-2 text-sm text-white"
        >
          {problem}
        </span>
      )}
    </button>
  );
}

/** Over a video, so its colours do not follow the theme. */
export const Badge = (props: { hidden?: boolean; children: React.ReactNode }) => (
  <span
    className={`grid size-11 place-items-center rounded-full bg-black/65 text-white ${props.hidden ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" : ""}`}
  >
    {props.children}
  </span>
);
export const PlayMark = () => <Play aria-hidden className="ml-0.5 size-5 fill-current" />;
