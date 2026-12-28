import type { Asset } from "../dock/assets.ts";
import { useAssets } from "../dock/assets.ts";
import { Progress } from "../ui/progress.tsx";
import { howFar, linesOf, type Making, stepOf, stillAt, stillsOf, stillUrl } from "./making.ts";

/** More would leave no room for the conversation. */
const MOST_LINES = 3;
const MOST_STILLS = 4;

/** What is being made in this project, each with its step, how far it is, and a picture. */
export function MakingList({ projectId, makings }: { projectId: string; makings: Making[] }) {
  const { data: assets } = useAssets(projectId);
  const lines = linesOf(makings);
  if (!lines.length) return null;
  return (
    <section aria-label="Being made" className="mx-4 flex-none border-t border-bg-3 py-2 text-sm">
      <ul className="flex flex-col gap-2">
        {lines.slice(0, MOST_LINES).map((one) => (
          <Line key={one.id} one={one} asset={assets?.find((a) => a.id === one.assetId)} />
        ))}
      </ul>
      {lines.length > MOST_LINES && (
        <p className="mt-2 text-text-2">and {lines.length - MOST_LINES} more</p>
      )}
    </section>
  );
}

function Line({ one, asset }: { one: Making; asset?: Asset }) {
  const name = asset?.name ?? "Your file";
  // The picture goes on with the film.
  const still = stillAt(asset?.stills, one.progress * (asset?.durationMs ?? 0));
  return (
    <li className="flex items-center gap-2.5">
      {still && asset?.projectId && (
        <img
          src={stillUrl(asset.projectId, still.still)}
          alt=""
          className="h-12 w-auto flex-none rounded-clip"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="flex justify-between gap-2">
          <span className="truncate" title={name}>
            {name}
          </span>
          <span className="flex-none text-text-2 tabular-nums">{howFar(one)}</span>
        </p>
        <Progress className="my-1" value={one.progress} label={`Making ${name}`} />
        <p className="text-text-2">{stepOf(one)}</p>
      </div>
    </li>
  );
}

/** The newest pictures of the shots that the assistant has looked at. */
export function Stills({ projectId, one }: { projectId: string; one: Making }) {
  const stills = stillsOf(one);
  if (!stills.length) return null;
  const before = Math.max(0, stills.length - MOST_STILLS);
  return (
    <ul aria-label="First pictures" className="flex gap-1">
      {stills.slice(-MOST_STILLS).map((still, i) => (
        <li key={still} className="min-w-0">
          <img
            src={stillUrl(projectId, still)}
            alt={`Shot ${before + i + 1}`}
            className="max-h-32 rounded-clip object-contain"
          />
        </li>
      ))}
    </ul>
  );
}
