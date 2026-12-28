import { NARRATOR, type Plan } from "@picassio/server/plan";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { clock, dollars } from "../chat/words.ts";
import type { ApiError } from "../lib/api.ts";
import { readAgain } from "../lib/queries.ts";
import { nameOf } from "../recreate/recipe.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { SavedText as Text } from "../ui/saved-text.tsx";
import { toast } from "../ui/toast.tsx";
import { LimitField } from "./brief-form.tsx";
import { draftOf } from "./draft.ts";
import {
  changeScene,
  moveScene,
  planMs,
  removeScene,
  restoreScene,
  type Scene,
  sayInstead,
  sceneMs,
} from "./plan.ts";
import { isOutdated, type Request, type Run, resume, runKey } from "./server.ts";

const seconds = (ms: number) => clock(Math.round(ms / 1000) * 1000);

const FIRST = { pictures: "Make the pictures", shot: "Make one shot", all: "Make the video" };

/** The script and its scenes, to read and change before the video is made. */
export function PlanEditor({ run, first, onNew }: { run: Run; first: Plan; onNew(): void }) {
  const queries = useQueryClient();
  const [draft] = useState(() => draftOf(queries, run.id, first));
  const { plan, unsaved } = useStore(draft.store);
  const { version, takeNewest, save, edit } = draft;
  useEffect(() => draft.refresh(first), [draft, first]);
  const { list, keepFocus } = useKeptFocus(plan);
  const [limit, setLimit] = useState(run.budgetUsd);
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  /** Set when the button goes down, so that a script that comes before it is up is not approved. */
  const seen = useRef<number>(undefined);
  const press = () => {
    seen.current = draft.replaced();
  };
  const { recreate } = run.input.request as Request;
  const guesses = plan.bible.facts.filter((f) => !f.given);

  const approve = async () => {
    // Taken now: the button can go down again while this runs.
    const before = seen.current;
    seen.current = undefined;
    setStarting(true);
    setRefused(null);
    const changed =
      "The script was changed in another window. This is the newest one: read it, then make the video.";
    try {
      if (await save(before)) {
        await resume(run.id, { version: version(), budgetUsd: limit });
        await readAgain(queries, runKey(run.id));
      } else if (!draft.store.getState().unsaved) setRefused(changed);
    } catch (error) {
      const { message, code } = error as ApiError;
      setRefused(code === "changed_meanwhile" ? changed : message);
      if (isOutdated(error)) await takeNewest().catch(() => {});
    }
    setStarting(false);
  };
  const remove = (scene: Scene, index: number) => {
    const next = plan.scenes[index + 1] ?? plan.scenes[index - 1];
    if (next) keepFocus(next.id, "remove");
    edit((p) => removeScene(p, scene.id));
    toast(`Scene ${index + 1} removed`, {
      action: { label: "Undo", run: () => edit((p) => restoreScene(p, scene, index)) },
    });
  };

  return (
    // On a phone everything scrolls except the last step, so that the script has room.
    // The scroll padding keeps a field reached by keyboard above that step.
    <section
      aria-label="Script"
      className="flex min-h-0 flex-1 flex-col max-md:block max-md:scroll-pb-60 max-md:overflow-y-auto"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
        <Text
          label="Title"
          className="flex-none font-semibold text-lg"
          value={plan.title}
          max={100}
          onSave={(title) => edit((p) => ({ ...p, title }))}
        />
        {/* The server may doubt the script, for example its length. */}
        <p>{run.message ?? "Change anything, then make the video."}</p>
        <p className="text-sm text-text-2">
          {plan.scenes.length} scenes, about {seconds(planMs(plan))}
        </p>
        {guesses.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer">
              {guesses.length === 1 ? "1 claim" : `${guesses.length} claims`} to check: not from
              your brief
            </summary>
            <ul className="mt-1 list-disc pl-5 text-text-2">
              {guesses.map((f) => (
                <li key={f.text}>{f.text}</li>
              ))}
            </ul>
          </details>
        )}
        <ol ref={list} aria-label="Scenes" className="flex flex-col divide-y divide-bg-3">
          {plan.scenes.map((scene, i) => (
            <SceneRow
              key={scene.id}
              scene={scene}
              number={i + 1}
              chapter={
                plan.chapters.length > 1 && plan.scenes[i - 1]?.chapter !== scene.chapter
                  ? plan.chapters[scene.chapter]?.title
                  : undefined
              }
              last={i === plan.scenes.length - 1}
              onChange={(change) => edit((p) => changeScene(p, scene.id, change))}
              onSay={(line, who, words) => edit((p) => sayInstead(p, scene.id, line, who, words))}
              onMove={(by) => {
                keepFocus(scene.id, by === 1 ? "down" : "up");
                edit((p) => moveScene(p, scene.id, by));
              }}
              onRemove={() => remove(scene, i)}
            />
          ))}
        </ol>
      </div>
      <div className="flex-none border-t border-bg-3 px-4 pt-3 max-md:pb-3">
        <LimitField value={limit} onChange={setLimit} />
      </div>
      <footer className="flex flex-none flex-col gap-2 px-4 pt-2 max-md:sticky max-md:bottom-0 max-md:border-t max-md:border-bg-3 max-md:bg-bg-1 max-md:pb-3">
        <p className="text-sm text-text-2">
          The script cost {dollars(run.spentUsd)}. It stops at {dollars(limit)} and asks you.
        </p>
        {unsaved && (
          <p role="alert" className="text-danger text-sm">
            Not saved: {unsaved}{" "}
            <button type="button" className="underline" onClick={() => void save()}>
              Try again
            </button>
          </p>
        )}
        {refused && (
          <p role="alert" className="text-danger text-sm">
            <KeyMessage>{refused}</KeyMessage>
          </p>
        )}
        <Button
          look="primary"
          busy={starting}
          onPointerDown={press}
          // A held key goes down many times, and Space only presses when it comes up.
          onKeyDown={(event) => event.repeat || press()}
          onClick={() => void approve()}
        >
          {recreate
            ? `${FIRST[recreate.first ?? "pictures"]}, up to ${dollars(Math.max(0, limit - run.spentUsd))}`
            : "Make the video"}
        </Button>
      </footer>
      <div className="flex flex-none flex-col px-4 pt-2 pb-3">
        <Button look="quiet" onClick={onNew}>
          Write a new brief
        </Button>
      </div>
    </section>
  );
}

type Act = "up" | "down" | "remove";
/** A button that moves or goes away takes the keyboard with it, so the nearest one gets it back. */
function useKeptFocus(plan: Plan) {
  const list = useRef<HTMLOListElement>(null);
  const wanted = useRef<{ id: string; act: Act } | null>(null);
  useEffect(() => {
    if (!wanted.current) return;
    const { id, act } = wanted.current;
    wanted.current = null;
    const row = list.current?.querySelector(`[data-scene="${id}"]`);
    const buttons = [act, "up", "down"].map((a) =>
      row?.querySelector<HTMLElement>(`[data-act="${a}"]:enabled`),
    );
    (buttons.find(Boolean) ?? row?.querySelector<HTMLElement>("input"))?.focus();
  }, [plan]);
  return {
    list,
    keepFocus: (id: string, act: Act) => {
      wanted.current = { id, act };
    },
  };
}

interface RowProps {
  scene: Scene;
  number: number;
  chapter?: string;
  last: boolean;
  onChange(change: Partial<Scene>): void;
  onSay(line: number, who: string, words: string): void;
  onMove(by: 1 | -1): void;
  onRemove(): void;
}
function SceneRow({ scene, number, chapter, last, onChange, onSay, onMove, onRemove }: RowProps) {
  const name = `scene ${number}`;
  const { shot } = scene;
  // Whoever spoke here speaks again when their words were taken out and others are typed.
  const [speaker, setSpeaker] = useState<string>(NARRATOR);
  const speaks = shot?.says[0]?.who;
  if (speaks && speaks !== speaker) setSpeaker(speaks);
  const says = shot?.says.length ? shot.says : [{ who: "", words: scene.narration }];
  return (
    <li aria-label={`Scene ${number}`} data-scene={scene.id} className="flex flex-col gap-1 py-3">
      {chapter && <h3 className="mb-1 font-semibold">{chapter}</h3>}
      <div className="flex items-center gap-1">
        <span className="w-5 flex-none text-text-2">{number}</span>
        <span className="flex-1 text-sm text-text-2">{seconds(sceneMs(scene))}</span>
        <IconButton
          size="sm"
          label={`Move ${name} up`}
          data-act="up"
          disabled={number === 1}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden />
        </IconButton>
        <IconButton
          size="sm"
          label={`Move ${name} down`}
          data-act="down"
          disabled={last}
          onClick={() => onMove(1)}
        >
          <ArrowDown aria-hidden />
        </IconButton>
        <IconButton
          size="sm"
          label={`Remove ${name}`}
          data-act="remove"
          disabled={number === 1 && last}
          onClick={onRemove}
        >
          <Trash2 aria-hidden />
        </IconButton>
      </div>
      <div className="ml-6 flex flex-col gap-1">
        <Text
          label={`Headline of ${name}`}
          className="font-medium"
          value={scene.headline}
          max={60}
          onSave={(headline) => onChange({ headline })}
        />
        {says.map(({ who, words }, i) => (
          <div key={i}>
            {who && <span className="text-sm text-text-2">{nameOf(who)} says</span>}
            <Text
              long
              label={
                says.length > 1 ? `Words ${i + 1} of ${name}, ${nameOf(who)}` : `Words of ${name}`
              }
              value={words}
              max={700}
              empty={!!shot}
              placeholder={shot && "Nobody speaks here"}
              onSave={(text) => onSay(i, who || speaker, text)}
            />
          </div>
        ))}
        <Text
          long
          label={`Picture of ${name}`}
          className="text-sm text-text-2"
          value={scene.show}
          max={1000}
          onSave={(show) => onChange({ show })}
        />
      </div>
    </li>
  );
}
