import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor } from "../editor/store.ts";
import { api, needsNewKey, read } from "../lib/api.ts";
import { KeyMessage, providerName } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Loading } from "../ui/loading.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { Select } from "../ui/select.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { type Asset, applyStarted } from "./assets.ts";
import {
  aboutHowLong,
  change,
  type Draft,
  dollars,
  type Kind,
  loops,
  type MediaModel,
  modelOf,
  requestOf,
  takesFiles,
  useDraft,
} from "./draft.ts";
import { ChoiceRow, Row, SliderRow } from "./fields.tsx";
import { GenerateHistory } from "./generate-history.tsx";
import { ReferenceField } from "./reference-field.tsx";
import { placeWhenReady } from "./use-generated.ts";
import { VoiceField } from "./voice-field.tsx";

const KINDS: { value: Kind; label: string; prompt: string }[] = [
  { value: "image", label: "Picture", prompt: "What should the picture show?" },
  { value: "video", label: "Video", prompt: "What happens in the clip?" },
  { value: "voice", label: "Voice", prompt: "What should the voice say?" },
  { value: "music", label: "Music", prompt: "Style, mood and instruments" },
  { value: "sfx", label: "Sound", prompt: "Which sound do you need?" },
];
const LIKE_VIDEO = "auto";
const nothing = () => {};

/** Makes pictures, clips, voices, music and sounds, and shows what was made before. */
export function Generate() {
  const projectId = useEditor((s) => s.projectId);
  const models = useQuery({
    queryKey: ["media-models"],
    // The person may be back from adding a key in another tab.
    refetchOnWindowFocus: "always",
    queryFn: () => read(api.generate.models.$get({ query: {} })),
  });
  if (models.error)
    return (
      <EmptyState
        className="h-full"
        title="The list of models did not load"
        hint={models.error.message}
        action={<Button onClick={() => models.refetch()}>Try again</Button>}
      />
    );
  if (!models.data) return <Loading what="models" className="px-4 py-1.5" />;
  return (
    <div className="flex flex-col">
      <Form models={models.data} projectId={projectId} />
      <GenerateHistory models={models.data} projectId={projectId} />
    </div>
  );
}

function Form({ models, projectId }: { models: MediaModel[]; projectId: string }) {
  const draft = useDraft();
  const model = modelOf(models, draft);
  if (!model) return null;
  const { prompt } = KINDS.find((k) => k.value === draft.kind)!;
  return (
    <form
      aria-label="Generate"
      className="flex flex-col gap-3 px-4 pt-1.5 pb-4"
      onSubmit={(event) => event.preventDefault()}
    >
      <Segmented
        label="What to make"
        value={draft.kind}
        onChange={(kind) => change({ kind })}
        options={KINDS}
      />
      <Textarea
        aria-label="Prompt"
        className="max-h-60 min-h-13"
        placeholder={prompt}
        value={draft.prompt}
        onChange={(event) => change({ prompt: event.target.value })}
      />
      {takesFiles(draft.kind) && <Files draft={draft} model={model} />}
      <div className="flex flex-col gap-1.5">
        <Row label="Model">
          <Select
            label="Model"
            size="sm"
            className="w-full"
            value={model.id}
            onChange={(id) => change({ models: { ...draft.models, [draft.kind]: id } })}
            options={models
              .filter((m) => m.kind === draft.kind)
              .map((m) => ({
                value: m.id,
                label: m.label,
                hint: (
                  <>
                    {m.note}
                    <span className="block text-text-3">
                      {m.available ? m.price : `Needs a key for ${providerName(m.provider)}`}
                    </span>
                  </>
                ),
              }))}
          />
        </Row>
        <Settings draft={draft} model={model} />
      </div>
      <Start draft={draft} model={model} projectId={projectId} />
    </form>
  );
}

function Files({ draft, model }: { draft: Draft; model: MediaModel }) {
  const { references, endFrame, kind } = draft;
  const { image, video } = model.references ?? {};
  // The first file decides which models fit, so there is always room for one.
  const most = Math.max(1, (image?.max ?? 0) + (video ? 1 : 0));
  const first = kind === "image" ? "Start from a picture" : "Start from a picture or clip";
  return (
    <>
      <ReferenceField
        label="Start from"
        add={references.length ? "Add another" : first}
        kinds={kind === "image" ? ["image"] : ["image", "video"]}
        most={most}
        value={references}
        onChange={(references) => change({ references })}
      />
      {model.endFrame && references.length > 0 && (
        <ReferenceField
          label="End on"
          add="End on a picture"
          kinds={["image"]}
          most={1}
          value={endFrame ? [endFrame] : []}
          onChange={([endFrame = null]) => change({ endFrame })}
        />
      )}
    </>
  );
}

const list = (values: string[]) => values.map((value) => [value, value] as const);

/** Only what the chosen model can do. */
function Settings({ draft, model }: { draft: Draft; model: MediaModel }) {
  const { aspects, resolutions, durationMs: length, voices } = model;
  const changesClip = !!model.references?.video;
  return (
    <>
      {aspects && (
        <ChoiceRow
          label="Shape"
          value={draft.aspect && aspects.includes(draft.aspect) ? draft.aspect : LIKE_VIDEO}
          options={[
            [LIKE_VIDEO, draft.references.length ? "Like the picture" : "Like this project"],
            ...list(aspects),
          ]}
          onSave={(aspect) => change({ aspect: aspect === LIKE_VIDEO ? undefined : aspect })}
        />
      )}
      {resolutions && (
        <ChoiceRow
          label="Size"
          value={
            draft.resolution && resolutions.includes(draft.resolution)
              ? draft.resolution
              : resolutions[0]!
          }
          options={list(resolutions)}
          onSave={(resolution) => change({ resolution })}
        />
      )}
      {voices && <VoiceRows draft={draft} voices={voices} samples={model.available} />}
      {changesClip && (
        <SliderRow
          label="Clip from"
          value={draft.startMs / 1000}
          min={0}
          max={3600}
          slideTo={[0, 60]}
          step={0.1}
          unit="s"
          reset={0}
          onShow={nothing}
          onSave={(s) => change({ startMs: Math.round(s * 1000) })}
        />
      )}
      {length && (
        <SliderRow
          label="Length"
          value={
            Math.min(length.max, Math.max(length.min, draft.durationMs ?? length.default)) / 1000
          }
          min={length.min / 1000}
          max={length.max / 1000}
          step={length.whole ? 1 : 0.5}
          unit="s"
          reset={length.default / 1000}
          onShow={nothing}
          onSave={(s) => change({ durationMs: Math.round(s * 1000) })}
        />
      )}
      {model.sound && (
        <Checkbox
          label="With sound"
          checked={draft.sound}
          onChange={(sound) => change({ sound })}
        />
      )}
      {loops(model) && (
        <Checkbox
          label="Can repeat without a gap"
          checked={draft.loop}
          onChange={(loop) => change({ loop })}
        />
      )}
      {model.lyrics && (
        <Textarea
          aria-label="Words to sing"
          className="mt-1 max-h-40"
          placeholder="Words to sing. Leave empty for music without singing."
          maxLength={3500}
          value={draft.lyrics}
          onChange={(event) => change({ lyrics: event.target.value })}
        />
      )}
    </>
  );
}

const languages = new Intl.DisplayNames(["en"], { type: "language" });

function VoiceRows({
  draft,
  voices,
  samples,
}: {
  draft: Draft;
  voices: NonNullable<MediaModel["voices"]>;
  /** The company plays its samples only to those who have a key. */
  samples: boolean;
}) {
  const chosen = voices.find((v) => v.id === draft.voice) ?? voices[0]!;
  const spoken = [...new Set(voices.flatMap((v) => v.languages ?? []))];
  const [language, setLanguage] = useState(chosen.languages?.[0] ?? "");
  const speaks = (code: string) => voices.filter((v) => !v.languages || v.languages.includes(code));
  // Voices of another model may not speak the language that was chosen before.
  const shown = spoken.includes(language) ? language : (chosen.languages?.[0] ?? "");
  const offered = spoken.length ? speaks(shown) : voices;
  const choose = (voice: string) => change({ voice });
  return (
    <>
      {spoken.length > 1 && (
        <ChoiceRow
          label="Language"
          value={shown}
          options={spoken.map((code) => [code, languages.of(code) ?? code] as const)}
          onSave={(code) => {
            setLanguage(code);
            change({ voice: speaks(code)[0]!.id });
          }}
        />
      )}
      <Row label="Voice">
        {samples && offered.some((v) => v.sample) ? (
          <VoiceField voices={offered} value={chosen} onChange={choose} />
        ) : (
          <Select
            label="Voice"
            size="sm"
            className="w-full"
            value={chosen.id}
            onChange={choose}
            options={offered.map((v) => ({ value: v.id, label: v.name, hint: v.description }))}
          />
        )}
      </Row>
      <SliderRow
        label="Speed"
        value={draft.speed}
        min={0.7}
        max={1.2}
        step={0.05}
        unit="x"
        reset={1}
        onShow={nothing}
        onSave={(speed) => change({ speed })}
      />
    </>
  );
}

/** The value once it has stopped changing. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * The versions that were asked for last, kept until all are ordered. Pressing again after a lost
 * answer then goes on with the same ones and pays once, also when the panel was closed meanwhile.
 */
let order = { of: "", key: "", done: 0 };

/** The price, and the button that spends it. */
function Start({
  draft,
  model,
  projectId,
}: {
  draft: Draft;
  model: MediaModel;
  projectId: string;
}) {
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const request = requestOf(draft, model, projectId);
  const asked = JSON.stringify(request);
  // Only a voice costs more for more words, so all else has a price before there are any.
  const priceable = request.prompt || (draft.kind === "voice" ? "" : "Anything");
  const settled = useSettled(JSON.stringify({ ...request, prompt: priceable }), 300);
  const estimate = useQuery({
    queryKey: ["estimate", settled],
    queryFn: () => read(api.generate.estimate.$post({ json: JSON.parse(settled) })),
    enabled: model.available && !!JSON.parse(settled).prompt,
    placeholderData: keepPreviousData,
    retry: false,
  });
  // What went wrong with the last request says nothing about this one.
  useEffect(() => setProblem(null), [asked]);

  if (!model.available)
    return (
      <p className="rounded-control bg-bg-2 p-3 text-sm text-text-2">
        <KeyMessage>
          {`Add a key for ${providerName(model.provider)} in Settings to use ${model.label}.`}
        </KeyMessage>
      </p>
    );

  /** Nobody pays a price they have not seen. */
  const priced =
    !!request.prompt && settled === asked && estimate.isSuccess && !estimate.isPlaceholderData;
  const start = async () => {
    setBusy(true);
    const atMs = playback.getState().timeMs;
    const of = `${draft.versions} ${asked}`;
    if (order.of !== of) order = { of, key: crypto.randomUUID(), done: 0 };
    const mine = order;
    try {
      for (; mine.done < draft.versions; mine.done++) {
        const headers = { "idempotency-key": `${mine.key}-${mine.done}` };
        const asset = await read(api.generate.$post({ json: request }, { headers }));
        if (draft.place && mine.done === 0) placeWhenReady(projectId, asset.id, { atMs });
        applyStarted(queries, asset as unknown as Asset);
      }
      if (order === mine) order = { of: "", key: "", done: 0 };
    } catch (error) {
      if (needsNewKey(error)) mine.key = crypto.randomUUID();
      setProblem((error as Error).message);
    }
    setBusy(false);
  };
  const wrong = problem ?? (request.prompt ? estimate.error?.message : null);
  return (
    <div className="flex flex-col gap-2">
      <Row label="Versions">
        <Segmented
          label="Versions"
          className="w-full"
          value={String(draft.versions)}
          onChange={(count) => change({ versions: Number(count) })}
          options={["1", "2", "3", "4"].map((value) => ({ value, label: value }))}
        />
      </Row>
      <Checkbox
        label={
          draft.versions > 1
            ? "Put the first one at the playhead when ready"
            : "Put it at the playhead when ready"
        }
        checked={draft.place}
        onChange={(place) => change({ place })}
      />
      <Button look="primary" className="mt-1 w-full" busy={busy} disabled={!priced} onClick={start}>
        Generate
        {estimate.data && priceable && !estimate.error && (
          <span className="tabular-nums">{dollars(estimate.data.usd * draft.versions)}</span>
        )}
      </Button>
      {wrong ? (
        <p role="alert" className="text-danger text-sm">
          <KeyMessage>{wrong}</KeyMessage>
        </p>
      ) : (
        <p className="text-center text-sm text-text-3">
          {estimate.data && priceable ? `Takes ${aboutHowLong(model.seconds)}.` : model.price}
        </p>
      )}
    </div>
  );
}
