import { hashKey, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "wouter";
import { dollars } from "../chat/words.ts";
import { needsNewKey } from "../lib/api.ts";
import { readKept, useKept } from "../lib/kept.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Switch } from "../ui/switch.tsx";
import type { First } from "./recipe.ts";
import type { StepProps } from "./recreate-page.tsx";
import { type Asked, make, usePrice } from "./server.ts";

/** The price of everything, and a cheap way to begin. The work itself shows in the editor. */
export function MakeIt({ item }: StepProps) {
  const { styleId, videoId, recipe, mine } = item;
  const [, go] = useLocation();
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // Kept until the server answers, so that asking again after a reload is not paid for twice.
  // shortcut: one attempt per video on a device, so a tab whose attempt another tab wrote over loses
  // it on a reload. Keep a list when people ask for two versions of a video at once.
  const attemptKey = `picassio.recreate.${videoId}.attempt`;
  const [attempt, keepAttempt] = useKept<string>(attemptKey, "");
  // Begins with what was asked for then, or the same button would ask for another video.
  const [asked] = useState(() => {
    const [before] = attempt ? JSON.parse(JSON.parse(attempt).of) : [];
    return before as Asked | undefined;
  });
  const [first, setFirst] = useState<First>(asked?.first ?? "pictures");
  const [clips, setClips] = useState(asked?.clips ?? false);
  const [justMakeIt, setJustMakeIt] = useState(asked?.justMakeIt ?? false);
  // shortcut: known only on this device, until the server says which project came from a video.
  const [made, keepMade] = useKept<string>(`picassio.recreate.${videoId}.project`, "");
  const saysWhat = mine.sameStory || !!mine.about;
  const price = usePrice(styleId, videoId, { mine, clips }, saysWhat);
  const costs = price.data;
  const samePrice = !!costs && costs.pictures >= costs.all[1] && costs.shot >= costs.all[1];
  const count = recipe.shots.length;
  const moving = recipe.shots.filter((shot) => shot.moves).length;
  const shots = count === 1 ? "the only shot" : `each of the ${count} shots`;
  const ways: { value: First; label: string; hint: string; button: string; most?: number }[] = [
    {
      value: "pictures",
      label: "The pictures first",
      hint: `One still picture for ${shots}. You see the characters and the look before anything moves.`,
      button: "Make the pictures",
      most: costs?.pictures,
    },
    {
      value: "shot",
      label: "One shot first",
      hint: "The first shot, finished, with its voice and sound.",
      button: "Make one shot",
      most: costs?.shot,
    },
    {
      value: "all",
      label: "The whole video",
      hint: costs ? `Ready in about ${Math.max(1, Math.round(costs.minutes))} min.` : "Every shot.",
      button: "Make the whole video",
      most: costs?.all[1],
    },
  ];
  const chosen = ways.find((way) => way.value === first)!;
  const { most } = chosen;

  const start = async () => {
    const wanted: Asked = { mine, clips, first, justMakeIt, budgetUsd: most! };
    // The fields of a recipe come in another order after a correction than after a reload.
    const of = hashKey([wanted, recipe]);
    // Another tab can clear the storage, or ask for something else, while this one needs its key.
    const before = [readKept<string>(attemptKey, ""), attempt]
      .filter(Boolean)
      .map((kept) => JSON.parse(kept) as { of: string; key: string })
      .find((kept) => kept.of === of);
    const key = before?.key ?? crypto.randomUUID();
    keepAttempt(JSON.stringify({ of, key }));
    setBusy(true);
    setRefused(null);
    try {
      const { projectId } = await make(styleId, videoId, { ...wanted, key });
      keepAttempt("");
      keepMade(projectId);
      void queries.invalidateQueries({ queryKey: ["projects"] });
      // Opens the editor at the work, not at an empty library.
      go(`/project/${projectId}`, { state: { brief: true } });
    } catch (problem) {
      if (needsNewKey(problem)) keepAttempt("");
      setRefused((problem as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="flex max-w-160 flex-col gap-6">
      <div>
        <h2 className="font-semibold text-lg">
          {costs
            ? `The whole video: ${dollars(costs.all[0])} to ${dollars(costs.all[1])}`
            : "The price of your video"}
        </h2>
        <p className="text-text-2">
          {samePrice
            ? "This video is short, so a part can cost as much as all of it. You can still look at a part before the rest is made."
            : "Begin with a small part. What you make now is kept and used in the whole video."}
        </p>
      </div>
      {moving > 0 && (
        <div>
          <Switch label="Make the shots move" checked={clips} disabled={busy} onChange={setClips} />
          <p className="text-sm text-text-2">
            {moving < count && `Only ${moving} of the ${count} shots move in the original. `}
            Moving shots cost more. Otherwise the camera moves over still pictures.
          </p>
        </div>
      )}
      {costs && price.current && (
        <dl
          aria-label="Estimated cost by part"
          className="grid grid-cols-2 gap-x-8 gap-y-1.5 sm:gap-x-12"
        >
          {Object.entries(costs.parts).map(([part, usd]) => (
            <div key={part} className="flex justify-between gap-2">
              <dt className="text-text-2 capitalize">{part}</dt>
              <dd className="tabular-nums">{dollars(usd)}</dd>
            </div>
          ))}
        </dl>
      )}
      <fieldset disabled={busy} className="flex flex-col gap-2">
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
              aria-label={label}
              className="mt-0.5 size-4 shrink-0 accent-(--primary)"
              checked={first === value}
              onChange={() => setFirst(value)}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{label}</span>
              <span className="block text-text-2">{hint}</span>
            </span>
            {most !== undefined && (
              <span className="shrink-0 font-medium">up to {dollars(most)}</span>
            )}
          </label>
        ))}
      </fieldset>
      <div>
        <Switch
          label="Just make it"
          checked={justMakeIt}
          disabled={busy}
          onChange={setJustMakeIt}
        />
        <p className="text-sm text-text-2">
          Without it, you read the script and change what you like before any picture is made.
        </p>
      </div>
      <div className="flex flex-col items-start gap-2">
        {!saysWhat && (
          <p role="alert" className="flex flex-wrap items-center gap-2">
            First say what your video is about, or choose the same story.
            <Button size="sm" onClick={() => go(`/recreate/${styleId}/yours`)}>
              Go to Yours
            </Button>
          </p>
        )}
        {price.error && (
          <p role="alert" className="flex flex-wrap items-center gap-2">
            <KeyMessage>{`No price yet: ${price.error.message}`}</KeyMessage>
            <Button size="sm" onClick={() => price.refetch()}>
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
        <Button
          look="primary"
          size="lg"
          busy={busy}
          className="max-sm:h-auto max-sm:min-h-11 max-sm:whitespace-normal max-sm:py-2"
          disabled={!saysWhat || !price.current || most === undefined}
          onClick={() => void start()}
        >
          {justMakeIt ? chosen.button : "Write the script"}
          {costs &&
            most !== undefined &&
            (justMakeIt
              ? `, up to ${dollars(most)}`
              : `, usually ${dollars(costs.parts.script)}, at most ${dollars(most)}`)}
        </Button>
        <p className="text-sm text-text-2">
          {!justMakeIt && "Then it stops and asks you to read it. "}
          {justMakeIt &&
            first !== "all" &&
            `It stops when the ${first === "shot" ? "shot is" : "pictures are"} ready and asks you. `}
          It opens as a project, where every shot, voice, sound and caption is its own clip.
        </p>
        {made && (
          <Button onClick={() => go(`/project/${made}`, { state: { brief: true } })}>
            Open the project you made from this
          </Button>
        )}
      </div>
    </div>
  );
}
