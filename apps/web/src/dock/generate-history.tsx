import { useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Plus } from "lucide-react";
import { useEditorStore } from "../editor/store.ts";
import { api, needsNewKey, read } from "../lib/api.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Menu } from "../ui/menu.tsx";
import { Progress } from "../ui/progress.tsx";
import { KIND_ICON, Picture, SoundPicture, useRights } from "./asset-card.tsx";
import { type Asset, applyAsset, applyStarted, useAssets } from "./assets.ts";
import { clock } from "./clock.ts";
import {
  change,
  dollars,
  draftFrom,
  type GenerateRequest,
  generationOf,
  leftOut,
  type MediaModel,
  type Reference,
} from "./draft.ts";
import { useAddToTimeline } from "./library.tsx";
import { type Job, soundRole, useMaking } from "./use-generated.ts";

/** Keys of presses that have no answer yet. Pressing again sends the same one, and pays once. */
const unanswered = new Map<string, string>();
async function payOnce<T>(
  press: string,
  send: (options: { headers: Record<string, string> }) => Promise<T>,
): Promise<T> {
  const key = unanswered.get(press) ?? crypto.randomUUID();
  unanswered.set(press, key);
  try {
    const answer = await send({ headers: { "idempotency-key": key } });
    unanswered.delete(press);
    return answer;
  } catch (error) {
    if (needsNewKey(error)) unanswered.delete(press);
    throw error;
  }
}

/** Everything made in this project, newest first, with the settings and the price. */
export function GenerateHistory({
  models,
  projectId,
}: {
  models: MediaModel[];
  projectId: string;
}) {
  const { data: assets } = useAssets(projectId);
  const making = useMaking(projectId);
  const made = assets?.filter((a) => generationOf(a));
  if (!made?.length) return null;
  return (
    <section aria-label="Made in this project" className="border-line border-t px-4 py-3">
      <h2 className="mb-2 font-semibold text-sm">Made in this project</h2>
      <ul className="flex flex-col gap-3">
        {made.map((asset) => (
          <Made key={asset.id} asset={asset} job={making.get(asset.id)} models={models} />
        ))}
      </ul>
    </section>
  );
}

function Made({ asset, job, models }: { asset: Asset; job?: Job; models: MediaModel[] }) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  const add = useAddToTimeline();
  const { data: everything = [] } = useAssets(null);
  const { request, costUsd } = generationOf(asset)!;
  // Not known for what somebody else in the project made.
  const price = costUsd === null ? null : dollars(costUsd);
  const { params = {}, durationMs, voice } = request;
  const model = models.find((m) => m.id === request.model);
  const ready = asset.status === "ready";
  const failed = asset.status === "failed";
  const Icon = KIND_ICON[asset.kind];

  const attempt = async (task: () => Promise<unknown>) => {
    try {
      await task();
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
  };
  const show = (started: unknown) => applyStarted(queries, started as Asset);
  // Trying again uses the money of whoever made it.
  const { isMine, mayDelete } = useRights(asset);
  const again = () =>
    attempt(async () =>
      show(
        await payOnce(`retry ${asset.id}`, (options) =>
          read(api.generate[":assetId"].retry.$post({ param: { assetId: asset.id } }, options)),
        ),
      ),
    );
  const another = () =>
    attempt(async () =>
      show(
        await payOnce(`another ${asset.id}`, (options) =>
          read(
            api.generate[":assetId"].vary.$post(
              { param: { assetId: asset.id }, json: {} },
              options,
            ),
          ),
        ),
      ),
    );
  const remove = () =>
    attempt(async () => {
      await read(api.assets[":id"].$delete({ param: { id: asset.id } }));
      applyAsset(queries, { ...asset, deletedAt: new Date().toISOString() });
    });
  const fill = (part: Parameters<typeof change>[0]) => {
    change(part);
    document.querySelector("form[aria-label=Generate]")?.scrollIntoView({ block: "start" });
  };
  const useSettings = () => {
    fill(draftFrom(request, everything));
    const missing = leftOut(request);
    if (!missing) return;
    const instead = ready ? ' "Make another" keeps everything.' : "";
    editor.getState().say(`This form cannot use these yet: ${missing}.${instead}`);
  };
  const self: Reference = { id: asset.id, kind: asset.kind, name: asset.name };
  const startFrom = (kind: GenerateRequest["kind"]) =>
    fill({ kind, prompt: "", references: [self], endFrame: null, startMs: 0 });

  const length = asset.durationMs ?? durationMs;
  const details = [
    model?.label ?? request.model,
    length && clock(length),
    request.aspect,
    request.resolution,
    voice && model?.voices?.find((v) => v.id === voice)?.name,
    params.sound === false && "no sound",
    price,
  ].filter(Boolean);

  return (
    <li className="flex gap-2.5">
      <div className="relative h-15 w-24 shrink-0 overflow-hidden rounded-clip bg-bg-0">
        {!ready ? (
          <Icon className="absolute inset-0 m-auto size-5 text-text-3" />
        ) : asset.kind === "audio" ? (
          <SoundPicture asset={asset} />
        ) : (
          <Picture asset={asset} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-1">
          <p className="line-clamp-2 min-w-0 flex-1 text-sm" title={request.prompt}>
            {request.prompt}
          </p>
          <Menu
            align="end"
            items={[
              { label: "Use these settings", onSelect: useSettings },
              ...(ready
                ? [{ label: ["Make another", price].filter(Boolean).join(", "), onSelect: another }]
                : []),
              ...(ready && asset.kind === "image"
                ? [
                    { label: "Make a video from it", onSelect: () => startFrom("video") },
                    { label: "Change it with words", onSelect: () => startFrom("image") },
                  ]
                : []),
              ...(ready && asset.kind === "video"
                ? [{ label: "Change it with words", onSelect: () => startFrom("video") }]
                : []),
              (ready || mayDelete) && "separator",
              ...(ready
                ? [
                    {
                      label: "Download",
                      onSelect: () => window.location.assign(`/api/assets/${asset.id}/download`),
                    },
                  ]
                : []),
              mayDelete && {
                label: "Remove",
                danger: true,
                disabled: !ready && !failed,
                onSelect: remove,
              },
            ]}
          >
            <button
              type="button"
              aria-label={`More for ${asset.name}`}
              className="grid size-6 shrink-0 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1"
            >
              <Ellipsis className="size-3.5" />
            </button>
          </Menu>
        </div>
        <p className="mt-0.5 text-text-3 text-xs">{details.join(" · ")}</p>
        {failed && (
          <p className="mt-1 text-danger text-sm">
            <KeyMessage>{asset.error ?? "This did not work. Try again."}</KeyMessage>
          </p>
        )}
        {!ready && !failed && (
          <div className="mt-1.5">
            <Progress value={job?.progress ?? 0} label={`Making ${asset.name}`} />
            <p className="mt-1 text-sm text-text-2">{job?.message ?? "Waiting to start"}</p>
          </div>
        )}
        <div className="mt-1.5 flex gap-2">
          {ready && (
            <Button size="sm" onClick={() => add(asset, soundRole(asset))}>
              <Plus /> Add to timeline
            </Button>
          )}
          {failed && isMine && (
            <Button size="sm" onClick={again}>
              Try again
            </Button>
          )}
          {!ready && !failed && job && (
            <Button
              size="sm"
              look="quiet"
              className="-ml-2"
              onClick={() =>
                attempt(() => read(api.jobs[":id"].cancel.$post({ param: { id: job.id } })))
              }
            >
              Cancel
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}
