import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useWriters } from "../chat/server.ts";
import { dollars } from "../chat/words.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { readAgain } from "../lib/queries.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Field } from "../ui/field.tsx";
import { NumberField } from "../ui/number-field.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { Select } from "../ui/select.tsx";
import { Switch } from "../ui/switch.tsx";
import { Textarea } from "../ui/textarea.tsx";
import {
  type Brief,
  FIRST,
  isReady,
  LANGUAGES,
  LENGTHS,
  lengthName,
  limitOf,
  SHAPES,
  toRequest,
  withOffered,
} from "./brief.ts";
import { estimate, start } from "./server.ts";

/** Asks what the video should be, and says what it will cost before anything is paid. */
export function BriefForm({ onStarted, onBack }: { onStarted(): void; onBack?(): void }) {
  const projectId = useEditor((s) => s.projectId);
  const saved = useEditor((s) => s.status === "saved");
  const queries = useQueryClient();
  const [kept, setBrief] = useKeptBrief(projectId);
  const brief = withOffered(kept, useWriters().models);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Pressing twice, or again after a lost answer, starts one run.
  const attempt = useRef({ of: "", key: "" });
  const set = (change: Partial<Brief>) => setBrief({ ...brief, ...change });

  const request = toRequest(brief, projectId);
  const cost = useCost(brief, projectId);
  const limit = limitOf(brief);
  const least = cost.data?.leastUsd ?? 0;
  const tooLow = least > limit;

  const send = async () => {
    const of = JSON.stringify(request);
    if (attempt.current.of !== of) attempt.current = { of, key: crypto.randomUUID() };
    setSending(true);
    setError(null);
    try {
      await start(request, attempt.current.key);
      setBrief({ ...brief, text: "" });
      await readAgain(queries, ["runs", projectId]);
      onStarted();
    } catch (problem) {
      setError((problem as Error).message);
    }
    setSending(false);
  };

  return (
    // Not a form: Enter in the spending limit must not start anything that costs money.
    <section aria-label="A whole video" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-1 pb-4">
        <Field
          label="What is the video about?"
          hint="Say who it is for, and any facts or words it must have."
        >
          <Textarea
            rows={5}
            className="max-h-80"
            maxLength={50_000}
            value={brief.text}
            onChange={(e) => set({ text: e.target.value })}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Length">
            <Select
              label="Length"
              value={String(brief.durationMs)}
              onChange={(ms) => set({ durationMs: Number(ms) })}
              options={LENGTHS.map((ms) => ({ value: String(ms), label: lengthName(ms) }))}
            />
          </Field>
          <Shape />
          <Field label="Language">
            <Select
              label="Language"
              value={brief.language}
              onChange={(language) => set({ language })}
              options={LANGUAGES}
            />
          </Field>
          <Field label="Pictures">
            <Select
              label="Pictures"
              value={brief.media}
              onChange={(media) => set({ media })}
              options={[
                { value: "none", label: "Drawn graphics" },
                { value: "images", label: "And made photos" },
                { value: "video", label: "And made clips" },
              ]}
            />
          </Field>
        </div>
        <div className="flex flex-col gap-1">
          <Switch
            label="A narrator speaks"
            checked={brief.narrator}
            onChange={(narrator) => set({ narrator })}
          />
          {/* Without a narrator the captions carry the words. */}
          <Switch
            label="Captions"
            checked={brief.captions || !brief.narrator}
            disabled={!brief.narrator}
            onChange={(captions) => set({ captions })}
          />
          <Switch label="Music" checked={brief.music} onChange={(music) => set({ music })} />
          <Switch
            label="Show me the script first"
            checked={brief.review}
            onChange={(review) => set({ review })}
          />
        </div>
        <Makers brief={brief} onChange={set} />
      </div>
      <footer className="flex flex-none flex-col gap-2 border-t border-bg-3 px-4 py-3">
        <LimitField value={limit} onChange={(limitUsd) => set({ limitUsd })} />
        <p aria-live="polite" className="text-sm text-text-2">
          {!isReady(brief) ? (
            "Write what it is about to see what it will cost."
          ) : tooLow ? (
            <span className="text-text-1">
              Writing the script can cost up to {dollars(least)}. Set a limit of at least that.
            </span>
          ) : cost.data ? (
            <>
              {/* Nothing in it has a known price. */}
              {cost.data.priceUnknown && cost.data.highUsd === 0
                ? "Ready"
                : cost.data.highUsd === 0
                  ? "Uses your own plan, ready"
                  : `Usually ${dollars(cost.data.lowUsd)} to ${dollars(cost.data.highUsd)}, ready`}{" "}
              in about {Math.max(1, Math.round(cost.data.minutes))} min. It stops at{" "}
              {dollars(limit)} and asks you.
              {cost.data.priceUnknown && (
                <span className="block text-text-1">
                  The price of a chosen model is not known, so its cost is not counted here or in
                  your limit.
                </span>
              )}
              {cost.data.highUsd > limit && (
                <span className="block text-text-1">
                  It may reach your limit before it is finished.
                </span>
              )}
            </>
          ) : cost.error ? (
            <>
              No price yet: <KeyMessage>{cost.error.message}</KeyMessage>{" "}
              <button type="button" className="underline" onClick={() => cost.refetch()}>
                Try again
              </button>
            </>
          ) : (
            "Working out the cost"
          )}
        </p>
        {error && (
          <p role="alert" className="text-danger text-sm">
            <KeyMessage>{error}</KeyMessage>
          </p>
        )}
        <Button
          look="primary"
          onClick={() => void send()}
          busy={sending}
          // The price is always seen before money is spent, and the server reads the saved shape.
          disabled={!isReady(brief) || !cost.data || tooLow || !saved}
        >
          {brief.review ? "Write the script" : "Make the video"}
        </Button>
        {onBack && (
          <Button look="quiet" onClick={onBack}>
            Back to the last video
          </Button>
        )}
      </footer>
    </section>
  );
}

/** Only a much longer text changes the price, so it is not asked for again on every letter. */
function useCost(brief: Brief, projectId: string) {
  // The limit does not change the price, and one that is too low must not hide it.
  const { brief: text, budgetUsd: _, ...choices } = toRequest(brief, projectId);
  return useQuery({
    queryKey: ["run-cost", choices, isReady(brief), Math.ceil(text.length / 2000)],
    enabled: isReady(brief),
    queryFn: () => estimate({ ...choices, brief: text }),
  });
}

export function LimitField({ value, onChange }: { value: number; onChange(usd: number): void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="font-medium">Spending limit</span>
      <NumberField
        label="Spending limit in dollars"
        prefix="$"
        value={value}
        min={0.1}
        max={1000}
        // Two decimals, so that a limit can be set to the cent.
        step={0.25}
        onChange={onChange}
        className="w-28"
      />
    </div>
  );
}

/** The shape belongs to the project, so the preview changes with it and it can be undone. */
function Shape() {
  const { width, height } = useEditor((s) => s.doc.canvas);
  const editor = useEditorStore();
  const current = SHAPES.find((s) => s.width * height === s.height * width);
  return (
    <Field label="Shape">
      <Select
        label="Shape"
        value={current?.value ?? null}
        placeholder={`${width} x ${height}`}
        options={SHAPES}
        onChange={(value) => {
          const shape = SHAPES.find((s) => s.value === value)!;
          const canvas = { width: shape.width, height: shape.height };
          editor.getState().commit("Change the shape", [{ type: "project.update", canvas }]);
        }}
      />
    </Field>
  );
}

const MODES = {
  auto: "Picks one model for short videos and a team for long ones.",
  single: "One model does it all, scene after scene.",
  team: "A strong model writes, and small ones draw scenes side by side.",
};

function Makers({ brief, onChange }: { brief: Brief; onChange(change: Partial<Brief>): void }) {
  const { models } = useWriters();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium">Who makes it</span>
      <Segmented
        label="Who makes it"
        value={brief.mode}
        onChange={(mode) => onChange({ mode })}
        options={[
          { value: "auto", label: "Automatic" },
          { value: "single", label: "One model" },
          { value: "team", label: "A team" },
        ]}
      />
      <p className="text-sm text-text-2">{MODES[brief.mode]}</p>
      {brief.mode === "single" && (
        <Select
          label="Model"
          value={brief.model ?? "auto"}
          onChange={(model) => onChange({ model: model === "auto" ? undefined : model })}
          options={[
            { value: "auto", label: "The strongest one" },
            ...models.map((m) => ({ value: m.id, label: m.label })),
          ]}
        />
      )}
    </div>
  );
}

/** A half-written brief survives a reload. */
function useKeptBrief(projectId: string): [Brief, (brief: Brief) => void] {
  const key = `picassio.brief.${projectId}`;
  const [brief, setBrief] = useState<Brief>(() => {
    try {
      return { ...FIRST, ...JSON.parse(sessionStorage.getItem(key) ?? "{}") };
    } catch {
      return FIRST;
    }
  });
  return [
    brief,
    (next) => {
      setBrief(next);
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
      } catch {}
    },
  ];
}
