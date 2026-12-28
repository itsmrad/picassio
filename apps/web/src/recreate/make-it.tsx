import { useState } from "react";
import { useLocation } from "wouter";
import { dollars } from "../chat/words.ts";
import { useKept } from "../lib/kept.ts";
import { VIDEO_WORK } from "../dock/open.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Switch } from "../ui/switch.tsx";
import { cx } from "../ui/cx.ts";
import type { First } from "./recipe.ts";
import type { StepProps } from "./recreate-page.tsx";
import { make, usePrice } from "./server.ts";

/** The price of everything, and a cheap way to begin. The work itself shows in the editor. */
export function MakeIt({ item }: StepProps) {
  const { id, recipe, mine } = item;
  // shortcut: remember the last project in this browser until the server links it to its example.
  const [projectId, setProjectId] = useKept<string>(`picassio.recreate.project.${id}`, "");
  const [, go] = useLocation();
  const [first, setFirst] = useState<First>("pictures");
  const [clips, setClips] = useState(false);
  const price = usePrice(id, mine, clips);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const costs = price.data;
  const motion = <Switch label="Make the shots move" checked={clips} onChange={(value) => {setClips(value);setRefused(null);}} disabled={busy} />;
  const previous = projectId && (
    <Button look="quiet" onClick={() => go(`/project/${projectId}${VIDEO_WORK}`)}>
      Open the project you made from this
    </Button>
  );
  if (!costs || price.error) return (
    <div className="flex max-w-160 flex-col gap-4">
      {motion}
      {price.error ? <div role="alert"><KeyMessage>{price.error.message}</KeyMessage> <Button onClick={() => void price.refetch()}>Try again</Button></div> : <p role="status">Getting the price…</p>}
      {previous}
    </div>
  );
  const [low, high] = costs.all;
  const count = recipe.shots.length;
  const ways: { value: First; label: string; hint: string; most: number; button: string }[] = [
    {
      value: "pictures",
      label: "The pictures first",
      hint: "Check the characters and the look in one picture per shot.",
      most: costs.pictures,
      button: "Make the pictures",
    },
    {
      value: "shot",
      label: "One shot first",
      hint: "See one finished shot before making the rest.",
      most: costs.shot,
      button: "Make one shot",
    },
    {
      value: "all",
      label: "The whole video",
      hint: count === 1 ? "Finish the video in one go." : `Make all ${count} shots in one go.`,
      most: high,
      button: "Make the whole video",
    },
  ];
  const chosen = ways.find((way) => way.value === first)!;

  const start = async () => {
    setBusy(true);
    setRefused(null);
    try {
      const made = await make(id, { mine, clips, first, budgetUsd: chosen.most });
      setProjectId(made.projectId);
      go(`/project/${made.projectId}${VIDEO_WORK}`);
    } catch (error) {
      setRefused((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="flex max-w-160 flex-col gap-6">
      <div>
        <h2 className="font-semibold text-lg">
          The whole video: {dollars(low)} to {dollars(high)}
        </h2>
        <p className="text-text-2">
          Begin with a small part. What you make now is kept and used in the whole video.
        </p>
      </div>
      {motion}
      <p className="text-text-2">About {costs.minutes} min for the whole video. Moving shots cost more.</p>
      <dl aria-label="Price by part" className="grid grid-cols-2 gap-x-8 gap-y-2 sm:gap-x-12">
        {Object.entries(costs.parts).map(([part, usd]) => <div key={part} className="flex justify-between gap-3"><dt className="capitalize">{part}</dt><dd>{dollars(usd)}</dd></div>)}
      </dl>
      <fieldset disabled={busy || price.isFetching} className="flex flex-col gap-2">
        <legend className="sr-only">What to make first</legend>
        {ways.map(({ value, label, hint, most }) => (
          <label
            key={value}
            className={cx(
              "flex cursor-pointer gap-3 rounded-dialog p-3 outline has-focus-visible:outline-2 has-focus-visible:outline-focus",
              first === value
                ? "bg-bg-3 outline-line-control"
                : "bg-bg-2 outline-line hover:bg-bg-3",
            )}
          >
            <input
              type="radio"
              name="first"
              className="mt-0.5 size-4 shrink-0 accent-(--primary)"
              checked={first === value}
              onChange={() => setFirst(value)}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{label}</span>
              <span className="block text-text-2">{hint}</span>
            </span>
            <span className="shrink-0 font-medium">up to {dollars(most)}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col items-start gap-2">
        {refused && (
          <p role="alert" className="text-danger">
            <KeyMessage>{refused}</KeyMessage>
          </p>
        )}
        <Button look="primary" size="lg" busy={busy} disabled={price.isFetching} onClick={() => void start()}>
          {chosen.button}, up to {dollars(chosen.most)}
        </Button>
        <p className="text-sm text-text-2">
          It stops at {dollars(chosen.most)} and asks you. It opens as a project, where every shot,
          voice, sound and caption is its own clip.
        </p>
        {previous}
      </div>
    </div>
  );
}
