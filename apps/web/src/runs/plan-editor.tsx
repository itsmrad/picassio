import type { Plan } from "@picassio/server/plan";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { clock, dollars } from "../chat/words.ts";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { toast } from "../ui/toast.tsx";
import { LimitField } from "./brief-form.tsx";
import { changeScene, moveScene, planMs, removeScene, type Scene, sceneMs } from "./plan.ts";
import { type Run, resume, savePlan } from "./server.ts";

const seconds = (ms: number) => clock(Math.round(ms / 1000) * 1000);

/** The script and its scenes, to read and change before the video is made. */
export function PlanEditor({ run, first }: { run: Run; first: Plan }) {
  const queries = useQueryClient();
  const { plan, edit, saved } = usePlan(run, first);
  const [limit, setLimit] = useState(run.budgetUsd);
  const [starting, setStarting] = useState(false);
  const guesses = plan.bible.facts.filter((f) => !f.given);

  const approve = async () => {
    setStarting(true);
    try {
      if (await saved()) await resume(run.id, limit);
      await queries.invalidateQueries({ queryKey: ["run", run.id] });
    } catch (error) {
      toast((error as Error).message, { kind: "error" });
    }
    setStarting(false);
  };

  return (
    <section aria-label="Script" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
        <Text
          label="Title"
          className="font-semibold text-lg"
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
        <ol aria-label="Scenes" className="flex flex-col divide-y divide-bg-3">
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
              onMove={(by) => edit((p) => moveScene(p, scene.id, by))}
              onRemove={() => edit((p) => removeScene(p, scene.id))}
            />
          ))}
        </ol>
      </div>
      <footer className="flex flex-none flex-col gap-2 border-t border-bg-3 px-4 py-3">
        <LimitField value={limit} onChange={setLimit} />
        <p className="text-sm text-text-2">
          The script cost {dollars(run.spentUsd)}. It stops at {dollars(limit)} and asks you.
        </p>
        <Button look="primary" busy={starting} onClick={() => void approve()}>
          Make the video
        </Button>
      </footer>
    </section>
  );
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
    <li aria-label={`Scene ${number}`} className="flex flex-col gap-1 py-3">
      {chapter && <h3 className="mb-1 font-semibold">{chapter}</h3>}
      <div className="flex items-center gap-1">
        <span className="w-5 flex-none text-text-2">{number}</span>
        <span className="flex-1 text-sm text-text-2">{seconds(sceneMs(scene))}</span>
        <IconButton
          size="sm"
          label={`Move ${name} up`}
          disabled={number === 1}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden />
        </IconButton>
        <IconButton size="sm" label={`Move ${name} down`} disabled={last} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden />
        </IconButton>
        <IconButton
          size="sm"
          label={`Remove ${name}`}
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
          max={400}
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
  const latest = useRef(first);
  const version = useRef(first.version);
  const saving = useRef(Promise.resolve(true));

  const save = async (next: Plan) => {
    try {
      const { plan: kept } = await savePlan(run.id, { ...next, version: version.current });
      version.current = kept!.version;
      return true;
    } catch (error) {
      toast((error as Error).message, { kind: "error" });
      // Changed in another tab, or already approved: show what the server has.
      await queries.invalidateQueries({ queryKey: ["run", run.id] });
      const known = queries.getQueryData<Run>(["run", run.id])?.plan;
      if (known) {
        version.current = known.version;
        latest.current = known;
        setPlan(known);
      }
      return false;
    }
  };
  return {
    plan,
    edit(change: (plan: Plan) => Plan) {
      const next = change(latest.current);
      latest.current = next;
      setPlan(next);
      saving.current = saving.current.then(() => save(next));
    },
    /** Resolves to false when the last change was not saved. The next call starts afresh. */
    saved() {
      const result = saving.current;
      saving.current = Promise.resolve(true);
      return result;
    },
  };
}
