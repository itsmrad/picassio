import type { Plan } from "@picassio/server/plan";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clock, dollars } from "../chat/words.ts";
import { readAgain } from "../lib/queries.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { toast } from "../ui/toast.tsx";
import { LimitField } from "./brief-form.tsx";
import {
  changeScene,
  moveScene,
  planMs,
  removeScene,
  restoreScene,
  type Scene,
  sceneMs,
} from "./plan.ts";
import { getRun, isOutdated, type Run, resume, runKey, savePlan } from "./server.ts";

const seconds = (ms: number) => clock(Math.round(ms / 1000) * 1000);

/** The script and its scenes, to read and change before the video is made. */
export function PlanEditor({ run, first, onNew }: { run: Run; first: Plan; onNew(): void }) {
  const queries = useQueryClient();
  const { plan, unsaved, version, takeNewest, save, edit } = usePlan(run, first);
  const { list, keepFocus } = useKeptFocus(plan);
  const [limit, setLimit] = useState(run.budgetUsd);
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const guesses = plan.bible.facts.filter((f) => !f.given);

  const approve = async () => {
    setStarting(true);
    setRefused(null);
    try {
      if (await save()) {
        await resume(run.id, { version: version.current, budgetUsd: limit });
        await readAgain(queries, runKey(run.id));
      }
    } catch (error) {
      setRefused((error as Error).message);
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
    <section aria-label="Script" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
        <Text
          label="Title"
          className="flex-none font-semibold text-lg"
          value={plan.title}
          max={100}
          onSave={(title) => edit((p) => ({ ...p, title }))}
        />
        <p className="text-sm text-text-2">
          {plan.scenes.length} scenes, about {seconds(planMs(plan))}. Change anything, then make the
          video.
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
              onMove={(by) => {
                keepFocus(scene.id, by === 1 ? "down" : "up");
                edit((p) => moveScene(p, scene.id, by));
              }}
              onRemove={() => remove(scene, i)}
            />
          ))}
        </ol>
      </div>
      <footer className="flex flex-none flex-col gap-2 border-t border-bg-3 px-4 py-3">
        <LimitField value={limit} onChange={setLimit} />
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
        <Button look="primary" busy={starting} onClick={() => void approve()}>
          Make the video
        </Button>
        <Button look="quiet" onClick={onNew}>
          Write a new brief
        </Button>
      </footer>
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
  onMove(by: 1 | -1): void;
  onRemove(): void;
}
function SceneRow({ scene, number, chapter, last, onChange, onMove, onRemove }: RowProps) {
  const name = `scene ${number}`;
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
        <Text
          long
          label={`Words of ${name}`}
          value={scene.narration}
          max={700}
          onSave={(narration) => onChange({ narration })}
        />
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

interface TextProps {
  label: string;
  value: string;
  max: number;
  long?: boolean;
  className?: string;
  onSave(text: string): void;
}
/** Saves when the person leaves the field. Empty text goes back to what it was. */
function Text({ label, value, max, long, className, onSave }: TextProps) {
  const Control = long ? Textarea : Input;
  return (
    <Control
      key={value}
      aria-label={label}
      title={label}
      defaultValue={value}
      maxLength={max}
      className={className}
      onBlur={(e: React.FocusEvent<HTMLInputElement & HTMLTextAreaElement>) => {
        const text = e.target.value.trim();
        if (!text) e.target.value = value;
        else if (text !== value) onSave(text);
      }}
    />
  );
}

/** The plan as the person sees it, saved after every change, one change at a time. */
function usePlan(run: Run, first: Plan) {
  const queries = useQueryClient();
  const [plan, setPlan] = useState(first);
  /** Why the last change is not on the server. It stays on the screen, to be saved again. */
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const latest = useRef(first);
  const onServer = useRef(first);
  const version = useRef(first.version);
  const saving = useRef(Promise.resolve(true));

  const show = (next: Plan) => {
    latest.current = next;
    setPlan(next);
  };
  /** Changed in another tab, or already approved: shows what the server has. */
  const takeNewest = async () => {
    const newest = await getRun(run.id);
    queries.setQueryData(runKey(run.id), newest);
    if (!newest.plan) return;
    onServer.current = newest.plan;
    version.current = newest.plan.version;
    show(newest.plan);
  };
  const saveLatest = async () => {
    const next = latest.current;
    if (next === onServer.current) return true;
    try {
      const answer = await savePlan(run.id, { ...next, version: version.current });
      version.current = answer.plan!.version;
      onServer.current = next;
      queries.setQueryData(runKey(run.id), answer);
      setUnsaved(null);
      return true;
    } catch (error) {
      const { message } = error as Error;
      try {
        if (!isOutdated(error)) throw error;
        await takeNewest();
        setUnsaved(null);
        toast(message, { kind: "error" });
      } catch {
        setUnsaved(message);
      }
      return false;
    }
  };
  /** Resolves to false when the script on the screen is not the one on the server. */
  const save = () => {
    saving.current = saving.current.then(saveLatest);
    return saving.current;
  };
  return {
    plan,
    unsaved,
    version,
    takeNewest,
    save,
    edit(change: (plan: Plan) => Plan) {
      show(change(latest.current));
      void save();
    },
  };
}
