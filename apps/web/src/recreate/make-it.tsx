import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { dollars } from "../chat/words.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import type { First } from "./recipe.ts";
import type { StepProps } from "./recreate-page.tsx";
import { make, usePrice } from "./server.ts";

/** The price of everything, and a cheap way to begin. The work itself shows in the editor. */
export function MakeIt({ item }: StepProps) {
  const { styleId, videoId, recipe, mine } = item;
  const [, go] = useLocation();
  const queries = useQueryClient();
  const [first, setFirst] = useState<First>("pictures");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const attempt = useRef({ of: "", key: "" });
  const prices = {
    pictures: usePrice(styleId, videoId, { mine, first: "pictures" }),
    shot: usePrice(styleId, videoId, { mine, first: "shot" }),
    all: usePrice(styleId, videoId, { mine, first: "all" }),
  };
  const all = prices.all.data;
  const count = recipe.shots.length;
  const shots = count === 1 ? "the only shot" : `each of the ${count} shots`;
  const ways: { value: First; label: string; hint: string; button: string }[] = [
    {
      value: "pictures",
      label: "The pictures first",
      hint: `One still picture for ${shots}. You see the characters and the look before anything moves.`,
      button: "Make the pictures",
    },
    {
      value: "shot",
      label: "One shot first",
      hint: "The first shot, finished: moving, with its voice and sound.",
      button: "Make one shot",
    },
    {
      value: "all",
      label: "The whole video",
      hint: all ? `Ready in about ${Math.max(1, Math.round(all.minutes))} min.` : "Every shot.",
      button: "Make the whole video",
    },
  ];
  const chosen = ways.find((way) => way.value === first)!;
  const { data: price, error } = prices[first];

  const start = async () => {
    const budgetUsd = price!.highUsd;
    const of = JSON.stringify([mine, first, budgetUsd]);
    if (attempt.current.of !== of) attempt.current = { of, key: crypto.randomUUID() };
    setBusy(true);
    setRefused(null);
    try {
      const { key } = attempt.current;
      const { projectId } = await make(styleId, videoId, { mine, first, budgetUsd, key });
      void queries.invalidateQueries({ queryKey: ["projects"] });
      // Opens the editor at the work, not at an empty library.
      go(`/project/${projectId}`, { state: { brief: true } });
    } catch (problem) {
      setRefused((problem as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="flex max-w-160 flex-col gap-6">
      <div>
        <h2 className="font-semibold text-lg">
          {all
            ? `The whole video: ${dollars(all.lowUsd)} to ${dollars(all.highUsd)}`
            : "The price of your video"}
        </h2>
        <p className="text-text-2">
          Begin with a small part. What you make now is kept and used in the whole video.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">What to make first</legend>
        {ways.map(({ value, label, hint }) => (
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
              aria-label={label}
              className="mt-0.5 size-4 shrink-0 accent-(--primary)"
              checked={first === value}
              onChange={() => setFirst(value)}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{label}</span>
              <span className="block text-text-2">{hint}</span>
            </span>
            {prices[value].data && (
              <span className="shrink-0 font-medium">
                up to {dollars(prices[value].data.highUsd)}
              </span>
            )}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col items-start gap-2">
        {error && !price && (
          <p role="alert" className="flex flex-wrap items-center gap-2">
            <KeyMessage>{`No price yet: ${error.message}`}</KeyMessage>
            <Button size="sm" onClick={() => prices[first].refetch()}>
              Try again
            </Button>
          </p>
        )}
        {refused && (
          <p role="alert" className="text-danger">
            <KeyMessage>{refused}</KeyMessage>
          </p>
        )}
        {/* The price is always seen before money is spent. */}
        <Button look="primary" size="lg" busy={busy} disabled={!price} onClick={() => void start()}>
          {chosen.button}
          {price && `, up to ${dollars(price.highUsd)}`}
        </Button>
        <p className="text-sm text-text-2">
          {price && `It stops at ${dollars(price.highUsd)} and asks you. `}It opens as a project,
          where every shot, voice, sound and caption is its own clip.
        </p>
      </div>
    </div>
  );
}
