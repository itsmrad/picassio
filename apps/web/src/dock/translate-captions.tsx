import { CAPTION_LANGUAGES, type CaptionLanguage, languageName } from "@picassio/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Picker } from "../chat/picker.tsx";
import { useEngines } from "../chat/server.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { saveFile } from "../export/save-file.ts";
import { api, read } from "../lib/api.ts";
import { useKept } from "../lib/kept.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { Progress } from "../ui/progress.tsx";
import { Select } from "../ui/select.tsx";
import { aboutHowLong, dollars } from "./draft.ts";
import { srtToVtt } from "./subtitles.ts";
import type { Job } from "./use-generated.ts";
import { isActive } from "./use-smart-jobs.ts";

const LANGUAGES = CAPTION_LANGUAGES.map((value) => ({ value, label: languageName(value) }));
const SHOW = [
  { value: "replace", label: "Replace the captions" },
  { value: "both", label: "Show both languages" },
  { value: "file", label: "Only a subtitle file" },
] as const;
type Show = (typeof SHOW)[number]["value"];
interface Result {
  language: string;
  summary: string;
  note?: string;
  /** Only when a file was asked for. */
  srt?: string;
}

/** Puts the captions into another language, once the person has seen the price. */
export function TranslateCaptions({ version, onBack }: { version: unknown; onBack(): void }) {
  const editor = useEditorStore();
  const queries = useQueryClient();
  const id = useEditor((s) => s.projectId);
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => backButton.current?.focus(), []);
  const [chosen, setLanguage] = useKept<CaptionLanguage | "">("picassio.captions.language", "");
  const language = CAPTION_LANGUAGES.find((code) => code === chosen);
  const [show, setShow] = useState<Show>("replace");
  const engines = useEngines();
  // Programs on this computer only answer in the chat.
  const models = engines.models.filter((e) => e.tier !== "own");
  const [wanted, setModel] = useKept("picassio.captions.model", "");
  const model = models.some((e) => e.id === wanted) ? wanted : engines.default;
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState("");

  const jobsKey = ["jobs", id, "captions.translate"];
  const { data: jobs = [] } = useQuery({
    queryKey: jobsKey,
    queryFn: () =>
      read(api.projects[":id"].jobs.$get({ param: { id }, query: { type: "captions.translate" } })),
    refetchInterval: (query) => (query.state.data?.some(isActive) ? 1500 : false),
  });
  const running = jobs.find(isActive);
  const last = running ? undefined : jobs[0];
  const result = last?.status === "succeeded" ? (last.result as unknown as Result) : undefined;

  const price = useQuery({
    // The captions are in it, because their length makes the price.
    queryKey: ["translation-price", id, version, language, model],
    queryFn: () =>
      read(
        api.projects[":id"].captions.translate.estimate.$post({
          param: { id },
          json: { language: language!, model },
        }),
      ),
    enabled: !!language && !!model && !running,
    retry: false,
  });

  const ask = async (request: () => Promise<Job>) => {
    setAsking(true);
    try {
      const job = await request();
      setAsked(job.id);
      queries.setQueryData<Job[]>(jobsKey, (known = []) => [
        job,
        ...known.filter((k) => k.id !== job.id),
      ]);
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
    setAsking(false);
  };
  const start = () =>
    ask(() =>
      read(
        api.projects[":id"].captions.translate.$post({
          param: { id },
          json: { language: language!, model, show },
        }),
      ),
    );
  const download = (kind: "srt" | "vtt") => {
    const { language, srt } = result!;
    const text = kind === "srt" ? srt! : srtToVtt(srt!);
    const type = kind === "srt" ? "application/x-subrip" : "text/vtt";
    saveFile(`captions-${language}.${kind}`, new Blob([text], { type }));
  };
  const unavailable = models.find((e) => e.id === model)?.unavailable;
  const problem =
    unavailable ??
    price.error?.message ??
    (last?.status === "failed" && last.id === asked ? last.error : null);

  return (
    <div className="flex flex-col gap-3 px-4 pt-1 pb-4">
      <Button ref={backButton} size="sm" look="quiet" className="-ml-2 self-start" onClick={onBack}>
        <ArrowLeft /> Captions
      </Button>
      <h3 className="font-semibold text-sm">Translate captions</h3>
      {running ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-text-2">
            {running.message ?? "Waiting to start"}. You can go on editing.
          </p>
          <Progress value={running.progress} label="Translating captions" />
          <Button
            size="sm"
            className="self-start"
            disabled={asking}
            onClick={() =>
              ask(() => read(api.jobs[":id"].cancel.$post({ param: { id: running.id } })))
            }
          >
            Cancel
          </Button>
        </div>
      ) : (
        <>
          <Select
            label="Translate into"
            placeholder="Choose a language"
            value={language ?? null}
            onChange={setLanguage}
            options={LANGUAGES}
          />
          <Select label="What to make" value={show} onChange={setShow} options={SHOW} />
          {show === "replace" && (
            <p className="text-sm text-text-2">
              The next translation will start from this one. To keep the original, show both
              languages.
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <Picker
              label="Model"
              value={model}
              onChange={setModel}
              options={models.map((e) => ({
                value: e.id,
                label: e.label,
                note: e.unavailable ?? "",
              }))}
            />
            {/* Nobody pays a price they have not seen. */}
            <Button
              size="sm"
              look="primary"
              disabled={!price.data || price.isFetching || !!unavailable || asking}
              onClick={start}
            >
              Translate
              {price.data && !price.data.priceUnknown && (
                <span className="tabular-nums">{dollars(price.data.usd)}</span>
              )}
            </Button>
          </div>
          {problem ? (
            <p role="alert" className="text-danger text-sm">
              <KeyMessage>{problem}</KeyMessage>
            </p>
          ) : (
            price.data && (
              <p className="text-sm text-text-2">
                Takes {aboutHowLong(price.data.seconds)}. The times stay the same.
                {price.data.priceUnknown
                  ? " We do not know what this model costs."
                  : dollars(price.data.mostUsd) !== dollars(price.data.usd) &&
                    ` Can cost up to about ${dollars(price.data.mostUsd)} if the model has to correct mistakes.`}
              </p>
            )
          )}
        </>
      )}
      {result && (result.srt || last!.id === asked) && (
        <div role="status" className="flex flex-col gap-2 rounded-control bg-bg-2 p-3 text-sm">
          <p>{result.summary}</p>
          {result.note && <p className="text-warn">{result.note}</p>}
          {result.srt && (
            <div className="flex gap-2">
              <Button size="sm" onClick={() => download("srt")}>
                Download SRT
              </Button>
              <Button size="sm" onClick={() => download("vtt")}>
                Download VTT
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
