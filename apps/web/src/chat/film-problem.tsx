import { CircleAlert } from "lucide-react";
import { useMemo } from "react";
import { FilmAgain } from "../dock/asset-card.tsx";
import { type Asset, useAssets } from "../dock/assets.ts";
import { useEditor } from "../editor/store.ts";

/** Says in the chat that a film on the timeline was not finished, why, and what to do. */
export function FilmProblem() {
  const projectId = useEditor((s) => s.projectId);
  const tracks = useEditor((s) => s.doc.tracks);
  const { data } = useAssets(projectId);
  const failed = useMemo(() => failedFilms(data ?? [], tracks), [data, tracks]);
  return failed.map((film) => (
    <section
      key={film.id}
      role="alert"
      className="mx-4 grid grid-cols-[16px_1fr] gap-2 border-t border-bg-3 py-2 text-sm"
    >
      <CircleAlert size={14} className="mt-px text-danger" aria-hidden />
      <div className="flex flex-col items-start gap-2">
        <p className="break-words">
          "{film.name}" is not finished. {film.error}
        </p>
        <FilmAgain asset={film} />
      </div>
    </section>
  ));
}

/** Films that are on the timeline and will not get any better by themselves. */
export function failedFilms(
  assets: Asset[],
  tracks: { clips: { type: string; assetId?: string }[] }[],
): Asset[] {
  const used = new Set(tracks.flatMap((t) => t.clips.map((clip) => clip.assetId)));
  return assets.filter((a) => a.film && a.error && used.has(a.id));
}
