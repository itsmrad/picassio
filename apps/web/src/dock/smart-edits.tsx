import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { Button, type ButtonProps } from "../ui/button.tsx";
import { Progress } from "../ui/progress.tsx";
import { Select } from "../ui/select.tsx";
import { Section } from "./fields.tsx";
import { openTab, useDock } from "./open.ts";
import { SMART, type SmartName } from "./smart.ts";
import { type Found, speaks } from "./transcript.ts";
import type { Job } from "./use-generated.ts";
import { isActive, reframes } from "./use-smart-jobs.ts";
import { useTranscripts } from "./use-transcripts.ts";

const SHAPES = [
  { value: "9:16", label: "Vertical 9:16" },
  { value: "4:5", label: "Portrait 4:5" },
  { value: "1:1", label: "Square 1:1" },
  { value: "4:3", label: "Classic 4:3" },
  { value: "16:9", label: "Wide 16:9" },
] as const;
type Shape = (typeof SHAPES)[number]["value"];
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
  const { data: jobs } = useQuery(reframes(projectId));
  const active = jobs?.find(isActive);
  const reframe = !!active || SMART.reframe.fits(doc, found);
  const cut = SMART.cut.fits(doc, found);
  const wanted = useDock((s) => s.wanted);
  const absent = wanted && !{ reframe, cut }[wanted];
  useEffect(() => {
    if (absent) useDock.setState({ wanted: null });
  }, [absent]);
  if (!reframe && !cut) return null;
  return (
    <Section title="Smart edits">
      <div className="flex flex-col gap-3">
        {reframe && <Reframe job={active ?? jobs?.[0]} locked={locked} />}
        {cut && <CutPauses found={found} locked={locked} />}
      </div>
    </Section>
  );
}

function Reframe({ job, locked }: { job?: Job; locked: boolean }) {
  const editor = useEditorStore();
  const queries = useQueryClient();
  const projectId = useEditor((s) => s.projectId);
  const { width, height } = useEditor((s) => s.doc.canvas);
  const [shape, setShape] = useState<Shape>(width < height ? "16:9" : "9:16");
  const [people, setPeople] = useState<People>("speaker");
  const [asking, setAsking] = useState(false);

  const ask = async (request: () => Promise<Job>) => {
    setAsking(true);
    try {
      const now = await request();
      queries.setQueryData(reframes(projectId).queryKey, (known = []) => {
        const others = known.filter((j) => j.id !== now.id);
        // An event may have told more already.
        const newer = known.find((j) => j.id === now.id && j.finishedAt);
        return [newer ?? now, ...others];
      });
    } catch (error) {
      editor.getState().say((error as Error).message, "error");
    }
    setAsking(false);
    // A button that waits loses the focus.
    if (document.activeElement === document.body) useDock.setState({ wanted: "reframe" });
  };
  const start = () =>
    ask(() =>
      read(
        api.smart[":name"].$post({
          param: { name: "reframe" },
          json: { projectId, input: { aspect: shape, people } },
        }),
      ),
    );

  if (job && isActive(job)) {
    const cancel = () => ask(() => read(api.jobs[":id"].cancel.$post({ param: { id: job.id } })));
    const now = job.message
      ? `${job.message}, ${Math.round(job.progress * 100)}%`
      : "Waiting to start";
    return (
      <Edit
        name="reframe"
        line={`${now}. You can go on editing.`}
        action={
          <EditButton name="reframe" aria-label="Cancel Reframe" busy={asking} onClick={cancel}>
            Cancel
          </EditButton>
        }
      >
        <Progress value={job.progress} label="Reframe" />
      </Edit>
    );
  }
  return (
    <Edit
      name="reframe"
      line="Changes the shape of the whole video."
      problem={job?.status === "failed" && job.error}
      action={
        <EditButton name="reframe" disabled={locked} busy={asking} onClick={start}>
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
        {problem && <p className="text-danger text-sm">{problem}</p>}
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
    if (document.activeElement === document.body) button.current?.focus();
    useDock.setState({ wanted: null });
  }, [wanted, rest.busy]);
  return <Button ref={button} size="sm" {...rest} />;
}
