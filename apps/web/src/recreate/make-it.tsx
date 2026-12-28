import { useState } from "react";
import { useLocation } from "wouter";
import { dollars } from "../chat/words.ts";
import { VIDEO_WORK } from "../dock/open.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import type { First } from "./recipe.ts";
import type { StepProps } from "./recreate-page.tsx";
import { make } from "./server.ts";

/** The price of everything, and a cheap way to begin. The work itself shows in the editor. */
export function MakeIt({ item }: StepProps) {
  const { id, recipe, costs, projectId } = item;
  const [, go] = useLocation();
  const [first, setFirst] = useState<First>("pictures");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [low, high] = costs.all;
  const count = recipe.shots.length;
  const ways: { value: First; label: string; hint: string; most: number; button: string }[] = [
    {
      value: "pictures",
      label: "The pictures first",
      hint: `One still picture for each of the ${count} shots. You see the characters and the look before anything moves.`,
      most: costs.pictures,
      button: "Make the pictures",
    },
    {
      value: "shot",
      label: "One shot first",
      hint: "The first shot, finished: moving, with its voice and sound.",
      most: costs.shot,
      button: "Make one shot",
    },
    {
      value: "all",
      label: "The whole video",
      hint: `All ${count} shots, ready in about ${costs.minutes} min.`,
      most: high,
      button: "Make the whole video",
    },
  ];
  const chosen = ways.find((way) => way.value === first)!;

  const start = async () => {
    setBusy(true);
    setRefused(null);
    try {
      go(`/project/${(await make(id, { first, budgetUsd: chosen.most })).projectId}${VIDEO_WORK}`);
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
      <fieldset className="flex flex-col gap-2">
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
        <Button look="primary" size="lg" busy={busy} onClick={() => void start()}>
          {chosen.button}, up to {dollars(chosen.most)}
        </Button>
        <p className="text-sm text-text-2">
          It stops at {dollars(chosen.most)} and asks you. It opens as a project, where every shot,
          voice, sound and caption is its own clip.
        </p>
        {projectId && (
          <Button look="quiet" onClick={() => go(`/project/${projectId}${VIDEO_WORK}`)}>
            Open the project you made from this
          </Button>
        )}
      </div>
    </div>
  );
}
