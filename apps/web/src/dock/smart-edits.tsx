import { findClip } from "@picassio/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { KeyMessage } from "../settings/key-link.tsx";
import { Button, type ButtonProps } from "../ui/button.tsx";
import { isFocusFree } from "../ui/keep-focus.ts";
import { Progress } from "../ui/progress.tsx";
import { Select } from "../ui/select.tsx";
import { useAssets } from "./assets.ts";
import { SpokenLanguage, useSpokenLanguage } from "./captions-panel.tsx";
import { aboutHowLong, dollars } from "./draft.ts";
import { Section } from "./fields.tsx";
import { openTab, useDock } from "./open.ts";
import { hasPicture, hasVoice, longTalk, madeBy, SMART, type SmartName, useTidy } from "./smart.ts";
import { captionsOf, type Found, speaks, staysBehind } from "./transcript.ts";
import type { Job } from "./use-generated.ts";
import { isActive, resultOf, type ServerEdit, smartJobs } from "./use-smart-jobs.ts";
import { useTranscripts, useWriteDown } from "./use-transcripts.ts";

export const SHAPES = [
  { value: "9:16", label: "Vertical 9:16" },
  { value: "4:5", label: "Portrait 4:5" },
  { value: "1:1", label: "Square 1:1" },
  { value: "4:3", label: "Classic 4:3" },
  { value: "16:9", label: "Wide 16:9" },
] as const;
export type Shape = (typeof SHAPES)[number]["value"];
/** Sizes are whole pixels, so a canvas is only nearly in shape. */
const hasShape = (canvas: { width: number; height: number }, shape: Shape) => {
  const [width = 1, height = 1] = shape.split(":").map(Number);
  return Math.abs(canvas.width / canvas.height - width / height) < 0.02;
};
const PEOPLE = [
  {
    value: "speaker",
    label: "Follow the speaker",
    hint: "Keeps the person who talks in view.",
  },
  {
    value: "split",
    label: "Stack two people",
    hint: "Shows both, one above the other, when they are far apart.",
  },
] as const;
type People = (typeof PEOPLE)[number]["value"];

/** What one press can do for the selected clips. Work that is going on stays in view. */
export function SmartEdits({ found, locked }: { found: Found[]; locked: boolean }) {
  const doc = useEditor((s) => s.doc);
  const projectId = useEditor((s) => s.projectId);
  const { data: reframes } = useQuery(smartJobs(projectId, "reframe"));
  const { data: cleanings } = useQuery(smartJobs(projectId, "cleanVoice"));
  const reframing = reframes?.find(isActive);
  const cleaning = cleanings?.find(isActive);
  const { data: cutOuts } = useQuery(smartJobs(projectId, "cutOut"));
  const cuttingOut = cutOuts?.find(isActive);
  const reframe = !!reframing || SMART.reframe.fits(doc, found);
  const cleanVoice = !!cleaning || SMART.cleanVoice.fits(doc, found);
  const cutOut = !!cuttingOut || SMART.cutOut.fits(doc, found);
  const cut = SMART.cut.fits(doc, found);
  const tidying = useTidy((s) => s.asked?.projectId === projectId && s.asked.clipIds);
  const tidied = tidying ? tidying.flatMap((id) => findClip(doc, id) ?? []) : found;
  const tidy = SMART.tidy.fits(doc, tidied);
  const long = longTalk(doc, found);
  const wanted = useDock((s) => s.wanted);
  const absent = wanted && !{ tidy, reframe, cutOut, cleanVoice, cut, moments: long }[wanted];
  useEffect(() => {
    if (absent) useDock.setState({ wanted: null });
  }, [absent]);
  if (!tidy && !reframe && !cutOut && !cleanVoice && !cut && !long) return null;
  return (
    <Section title="Smart edits">
      <div className="flex flex-col gap-3">
        {tidy && <Tidy found={tidied} locked={locked} working={!!tidying} />}
        {reframe && <Reframe job={reframing ?? reframes?.[0]} locked={locked} />}
        {cutOut && (
          <CopyEdit
            name="cutOut"
            found={found.filter(hasPicture)}
            job={cuttingOut ?? cutOuts?.[0]}
            locked={locked}
          />
        )}
        {cleanVoice && (
          <CopyEdit
            name="cleanVoice"
            found={found.filter((f) => hasVoice(doc, f))}
            job={cleaning ?? cleanings?.[0]}
            locked={locked}
          />
        )}
        {cut && <CutPauses found={found} locked={locked} />}
        {long && (
          <Edit
            name="moments"
            line="Picks parts of this video that work as short clips, and makes each one its own project."
            action={
              <EditButton
                name="moments"
                onClick={() => useDock.setState({ moments: { id: long.id, name: long.name } })}
              >
                Open
              </EditButton>
            }
          />
        )}
      </div>
    </Section>
  );
}

/** Starts and cancels an edit that runs on the server. */
function useServerEdit(name: ServerEdit) {
  const editor = useEditorStore();
  const queries = useQueryClient();
  const projectId = useEditor((s) => s.projectId);
  const [asking, setAsking] = useState(false);
  const ask = async (request: () => Promise<Job>) => {
    setAsking(true);
    let now: Job | undefined;
    try {
      const job = await request();
      now = job;
      queries.setQueryData(smartJobs(projectId, name).queryKey, (known = []) => {
        const others = known.filter((j) => j.id !== job.id);
        // An event may have told more already.
        const newer = known.find((j) => j.id === job.id && j.finishedAt);
        return [newer ?? job, ...others];
      });
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
    setAsking(false);
    // The answer swaps the button for another one, which takes the focus with it. React Query tells
    // of it in a timer of its own, before this one.
    await new Promise((swapped) => setTimeout(swapped));
    if (isFocusFree()) useDock.setState({ wanted: name });
    return now;
  };
  return {
    asking,
    start: (input: Record<string, unknown>) =>
      ask(() => read(api.smart[":name"].$post({ param: { name }, json: { projectId, input } }))),
    cancel: (id: string) => ask(() => read(api.jobs[":id"].cancel.$post({ param: { id } }))),
  };
}

function Working({ name, job }: { name: ServerEdit; job: Job }) {
  const { asking, cancel } = useServerEdit(name);
  const { title } = SMART[name];
  const now = job.message
    ? `${job.message}, ${Math.round(job.progress * 100)}%`
    : "Waiting to start";
  return (
    <Edit
      name={name}
      line={`${now}. You can go on editing.`}
      action={
        <EditButton
          name={name}
          aria-label={`Cancel ${title}`}
          busy={asking}
          onClick={() => cancel(job.id)}
        >
          Cancel
        </EditButton>
      }
    >
      <Progress value={job.progress} label={title} />
    </Edit>
  );
}

function Reframe({ job, locked }: { job?: Job; locked: boolean }) {
  const { asking, start } = useServerEdit("reframe");
  const canvas = useEditor((s) => s.doc.canvas);
  const [shape, setShape] = useState<Shape>(canvas.width < canvas.height ? "16:9" : "9:16");
  const [people, setPeople] = useState<People>("speaker");
  /** The one asked for here. How an older one went is old news. */
  const [asked, setAsked] = useState<{ job?: string; shape: Shape }>();

  if (job && isActive(job)) return <Working name="reframe" job={job} />;
  // An undo takes the shape back, and then there is nothing to explain.
  // shortcut: a reframe to the shape the video already had keeps its note after an undo, until
  // the project tells which edits a job made.
  const note =
    job?.status === "succeeded" &&
    job.id === asked?.job &&
    hasShape(canvas, asked.shape) &&
    resultOf(job).note;
  return (
    <Edit
      name="reframe"
      line={note || "Changes the shape of the whole video."}
      problem={job?.status === "failed" && job.error}
      action={
        <EditButton
          name="reframe"
          disabled={locked}
          busy={asking}
          onClick={async () =>
            setAsked({ job: (await start({ aspect: shape, people }))?.id, shape })
          }
        >
          Reframe
        </EditButton>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <Select
          label="New shape"
          size="sm"
          value={shape}
          options={SHAPES}
          disabled={locked}
          onChange={setShape}
        />
        <Select
          label="People"
          size="sm"
          value={people}
          options={PEOPLE}
          disabled={locked}
          onChange={setPeople}
        />
      </div>
    </Edit>
  );
}

const COPY_WORDS = {
  cutOut: {
    start: "Remove",
    line: "Keeps only the people. Takes a few minutes, for up to 60 seconds of a clip.",
    done: "The background is gone. Your file has not changed.",
  },
  cleanVoice: {
    start: "Clean",
    line: "Lowers noise and evens out loudness. Removes music too. People who talk at the same time can get quieter.",
    done: "The voice is cleaned. Your file has not changed.",
  },
};

/** An edit after which clips play a changed copy of their file, until the original is wanted. */
function CopyEdit({
  name,
  found,
  job,
  locked,
}: {
  name: keyof typeof COPY_WORDS;
  /** The selected clips that it is for. */
  found: Found[];
  job?: Job;
  locked: boolean;
}) {
  const projectId = useEditor((s) => s.projectId);
  const selected = useEditor((s) => s.selection).join();
  const { data: files } = useAssets(projectId);
  const { asking, start } = useServerEdit(name);
  /** What was asked for here, so that a problem is not shown at other clips. */
  const [asked, setAsked] = useState<{ job?: string; selected: string }>();

  if (job && isActive(job)) return <Working name={name} job={job} />;
  const clips = found.flatMap(({ clip }) => ("assetId" in clip && clip.assetId ? [clip] : []));
  const on = !clips.every(({ assetId }) => madeBy(files ?? [], assetId!, name));
  const words = COPY_WORDS[name];
  const failed =
    job?.status === "failed" && asked?.job === job.id && asked.selected === selected && job.error;
  return (
    <Edit
      name={name}
      line={on ? words.line : words.done}
      problem={failed}
      action={
        <EditButton
          name={name}
          disabled={locked}
          busy={asking || !files}
          onClick={async () => {
            const clipIds = clips.map((clip) => clip.id);
            setAsked({ job: (await start({ on, clipIds }))?.id, selected });
          }}
        >
          {on ? words.start : "Use original"}
        </EditButton>
      }
    />
  );
}

function Tidy({ found, locked, working }: { found: Found[]; locked: boolean; working: boolean }) {
  const doc = useEditor((s) => s.doc);
  const projectId = useEditor((s) => s.projectId);
  const said = useTranscripts(projectId, doc);
  const [language, setLanguage] = useSpokenLanguage();
  const [starting, setStarting] = useState(false);
  const talking = found.filter((f) => speaks(doc, f)).map((f) => f.clip);
  const isHere = ({ assetId }: { assetId: string }) =>
    talking.some((clip) => "assetId" in clip && clip.assetId === assetId);
  const missing = said.missing.filter(isHere);
  const files = said.files.filter(isHere);
  const down = useWriteDown({ ...said, missing }, language);
  const { priced, usd, seconds, refused } = down;

  if (working) {
    const listening = missing.find((m) => m.active)?.job;
    return (
      <Edit name="tidy" line="Writing down what is said, then it cuts. You can go on editing.">
        <Progress value={listening?.progress ?? 0} label={SMART.tidy.title} />
      </Edit>
    );
  }
  // Said before anything is paid.
  const captions = captionsOf(doc);
  const behind =
    !locked &&
    (staysBehind(doc, Math.min(...talking.map((clip) => clip.startMs))) ??
      (captions?.locked && captions));
  const failed = missing.find((m) => m.job?.status === "failed")?.job?.error;
  // One that was already started under Captions is only waited for.
  const ready = priced.length === down.files.length && !down.asking;
  return (
    <Edit
      name="tidy"
      line="Cuts pauses and filler words, then adds captions. One undo takes it all back."
      problem={
        behind
          ? `${behind.name} is locked. Unlock it in the timeline first.`
          : (files.find((f) => f.error)?.error?.message ?? refused ?? failed)
      }
      action={
        <EditButton
          name="tidy"
          disabled={locked || !!behind || !ready}
          busy={starting || files.some((f) => f.loading)}
          onClick={async () => {
            setStarting(true);
            const clipIds = talking.map((clip) => clip.id);
            if (await down.start()) useTidy.setState({ asked: { projectId, clipIds } });
            setStarting(false);
          }}
        >
          Start
          {usd > 0 && <span className="tabular-nums">{dollars(usd)}</span>}
        </EditButton>
      }
    >
      {down.files.length > 0 && (
        <div className="flex items-center gap-2">
          <SpokenLanguage value={language} disabled={locked} onChange={setLanguage} />
          {priced.length > 0 && (
            <p className="text-sm text-text-2">
              {usd === 0 && "Free. "}Takes {aboutHowLong(seconds)}.
            </p>
          )}
        </div>
      )}
    </Edit>
  );
}

function CutPauses({ found, locked }: { found: Found[]; locked: boolean }) {
  const doc = useEditor((s) => s.doc);
  const projectId = useEditor((s) => s.projectId);
  const selection = useEditor((s) => s.selection);
  const said = useTranscripts(projectId, doc);
  const assets = found.flatMap((f) => (speaks(doc, f) ? [f.clip.assetId] : []));
  const files = said.files.filter((f) => assets.includes(f.assetId));
  const loading = files.some((f) => f.loading);
  const unread = files.find((f) => f.error)?.error;
  const missing = said.missing.filter((m) => assets.includes(m.assetId));
  const listening = missing.find((m) => m.active)?.job;

  if (unread) return <Edit name="cut" problem={unread.message} />;
  if (listening) {
    return (
      <Edit name="cut" line="Writing down what is said first. You can go on editing.">
        <Progress value={listening.progress} label="Transcript" />
      </Edit>
    );
  }
  if (missing.length) {
    return (
      <Edit
        name="cut"
        line="Needs a transcript first. Start it under Captions."
        action={
          <EditButton name="cut" onClick={() => openTab("captions")}>
            Go to Captions
          </EditButton>
        }
      />
    );
  }
  if (!loading && !assets.some((id) => said.transcripts.get(id)?.length))
    return <Edit name="cut" line="No words were found in this clip, so there is nothing to cut." />;
  return (
    <Edit
      name="cut"
      line="Shows what goes and the time saved before it cuts."
      action={
        <EditButton
          name="cut"
          disabled={locked}
          busy={loading}
          onClick={() => useDock.setState({ cutting: selection.join() })}
        >
          Choose parts
        </EditButton>
      }
    />
  );
}

/** Its name, what it will change, and a button. */
function Edit({
  name,
  line,
  problem,
  action,
  children,
}: {
  name: SmartName;
  line?: string;
  problem?: string | false | null;
  action?: ReactNode;
  children?: ReactNode;
}) {
  // Without a button, nothing can take the focus. Later it would only be in the way.
  useEffect(() => {
    if (!action && useDock.getState().wanted === name) useDock.setState({ wanted: null });
  }, [action, name]);
  return (
    <section aria-label={SMART[name].title} className="flex flex-col gap-1.5">
      <div>
        <div className="flex min-h-6 items-center justify-between gap-3">
          <h4>{SMART[name].title}</h4>
          {action}
        </div>
        {line && <p className="text-sm text-text-2">{line}</p>}
        {problem && (
          <p className="text-danger text-sm">
            <KeyMessage>{problem}</KeyMessage>
          </p>
        )}
      </div>
      {children}
    </section>
  );
}

/** Takes the focus when the clip's menu asked for this edit, unless the person has moved on. */
function EditButton({ name, ...rest }: ButtonProps & { name: SmartName }) {
  const button = useRef<HTMLButtonElement>(null);
  const wanted = useDock((s) => s.wanted === name);
  useEffect(() => {
    if (!wanted || rest.busy) return;
    if (isFocusFree()) button.current?.focus();
    useDock.setState({ wanted: null });
  }, [wanted, rest.busy]);
  return <Button ref={button} size="sm" {...rest} />;
}
