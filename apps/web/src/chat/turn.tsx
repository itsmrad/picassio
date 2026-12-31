import { Check, ChevronRight, CircleAlert, LoaderCircle, Pencil, RotateCcw } from "lucide-react";
import { Fragment, memo, type ReactNode, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { fileUrl } from "../dock/assets.ts";
import { KeyMessage, saysSettings } from "../settings/key-link.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Textarea } from "../ui/textarea.tsx";
import { useAttachmentName, useFiles } from "./attach.tsx";
import { useMarkEdit, useMarkOps } from "./mark.ts";
import { OfferCard } from "./offer.tsx";
import { type Edit, isActive, type Part, PHASES, type Step, type Turn } from "./types.ts";
import { beingMade, countChanges, dollars, isSettings, lasted, siteOf, tooLong } from "./words.ts";

export interface TurnActions {
  stop(turn: Turn): void;
  retry(turn: Turn): void;
  /** False when it was not sent, so that the words stay. `onArrived`: it was sent after all. */
  resend(turn: Turn, text: string, onArrived: () => void): Promise<boolean>;
  /** False when it could not be undone. */
  undo(turn: Turn): Promise<boolean>;
  decide(turn: Turn, accept: boolean): void;
  answerOffer(turn: Turn, step: Step, accept: boolean): Promise<boolean>;
  /** Where the key is that the message is about. */
  openSettings(message: string): void;
}
interface Props {
  turn: Turn;
  /** What it changed that is still in place, or was undone. */
  edits: Edit[];
  /** The last one can be tried again. */
  last: boolean;
  /** It shows the newest price, and no answer is being written. */
  canAgree: boolean;
  /** A newer price took the place of the one it shows. */
  outdated: boolean;
  actions: TurnActions;
}

const standing = (edits: Edit[]) => edits.filter((e) => !e.undone);

/** One request, what was done about it, and what it changed. Drawn again only when it changed. */
export const TurnView = memo(function TurnView(props: Props) {
  const { turn, edits, actions, canAgree, outdated } = props;
  const priced = offerIn(turn);
  return (
    <article data-status={turn.status} className="flex flex-col gap-2">
      {turn.goesOn ? <GoesOn why={turn.goesOn} /> : <Prompt {...props} />}
      <Progress turn={turn} />
      {!isActive(turn) && edits.length > 0 && <Summary {...props} />}
      {turn.proposal && <Proposal {...props} />}
      {priced?.offer && (
        <OfferCard
          offer={priced.offer}
          open={canAgree}
          outdated={outdated}
          onAnswer={(accept) => actions.answerOffer(turn, priced, accept)}
        />
      )}
      <Ending {...props} />
    </article>
  );
});

/** The last price in an answer. */
export const offerIn = ({ parts }: Turn): Step | undefined =>
  parts.findLast((part) => part.type === "step" && part.offer) as Step | undefined;

const GoesOn = ({ why }: { why: string }) => (
  <p className="flex items-center gap-2 text-sm text-text-2">
    <Check size={14} className="text-ok" aria-hidden />
    {why}
  </p>
);

function Prompt({ turn, edits, actions }: Props) {
  const nameOf = useAttachmentName();
  const [draft, setDraft] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const kept = standing(edits).length;
  if (draft !== null) {
    const problem = tooLong(draft);
    const ready = draft.trim() && !problem && !sending;
    const send = async () => {
      if (!ready) return;
      setSending(true);
      const text = draft.trim();
      const sent = await actions.resend(turn, text, () =>
        // Words changed since then are a new message.
        setDraft((now) => (now?.trim() === text ? null : now)),
      );
      setSending(false);
      if (sent) setDraft(null);
    };
    return (
      <div className="ml-8 flex flex-col gap-2">
        <Textarea
          aria-label="Edit your message"
          autoFocus
          className="max-h-40"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setDraft(null);
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {problem && (
          <p role="status" className="text-danger text-sm">
            {problem}
          </p>
        )}
        {kept > 0 && (
          <p className="text-sm text-text-2">
            Sending again first undoes the {countChanges(kept)} made here.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button look="quiet" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button look="primary" disabled={!ready} onClick={() => void send()}>
            Send again
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="group relative ml-8">
      <div className="rounded-message bg-bg-2 px-2.5 py-2">
        <p className="whitespace-pre-wrap break-words">{turn.prompt}</p>
        {turn.attachments.length > 0 && (
          <ul className="mt-1 flex flex-col text-sm text-text-2">
            {turn.attachments.map((a) => (
              <li key={JSON.stringify(a)} className="truncate">
                {nameOf(a)}
              </li>
            ))}
          </ul>
        )}
      </div>
      {!isActive(turn) && (
        <IconButton
          size="sm"
          label="Edit and send again"
          className="absolute top-1.5 -left-7 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
          onClick={() => setDraft(turn.prompt)}
        >
          <Pencil aria-hidden />
        </IconButton>
      )}
    </div>
  );
}

function Progress({ turn }: { turn: Turn }) {
  const running = isActive(turn);
  // Runs of steps are shown together, between the text that was written around them.
  const groups: Array<{ key: number; text: string } | { key: number; steps: Step[] }> = [];
  turn.parts.forEach((part: Part, key) => {
    const last = groups.at(-1);
    if (part.type === "text") {
      if (part.text.trim()) groups.push({ key, text: part.text });
    } else if (last && "steps" in last) last.steps.push(part);
    else groups.push({ key, steps: [part] });
  });
  const last = turn.parts.at(-1);
  const steps = turn.parts.filter((part) => part.type === "step");
  const isFilm = steps.some(({ phase }) => phase);
  const quiet =
    !isFilm && running && (!last || (last.type === "step" && last.status !== "running"));
  return (
    <>
      {groups.map((group) =>
        "steps" in group ? (
          <Fragment key={group.key}>
            {!isFilm && <Steps steps={group.steps} open={running} />}
            <Made ids={group.steps.flatMap((step) => step.file ?? [])} />
          </Fragment>
        ) : (
          <Prose key={group.key} text={group.text} />
        ),
      )}
      {isFilm && <Film steps={steps} turn={turn} />}
      {quiet && (
        <p className="flex items-center gap-2 text-sm text-text-2">
          <LoaderCircle size={14} className="animate-spin" aria-hidden />
          {last ? "Working out the next step" : "Reading your project"}
        </p>
      )}
    </>
  );
}

const PROSE =
  "flex flex-col gap-2 break-words [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded-clip [&_code]:bg-bg-3 [&_code]:px-1 [&_code]:text-sm [&_:is(h1,h2,h3,h4)]:font-semibold [&_:is(ul,ol)]:flex [&_:is(ul,ol)]:flex-col [&_:is(ul,ol)]:gap-1 [&_:is(ul,ol)]:pl-4 [&_ol]:list-decimal [&_pre]:overflow-x-auto [&_strong]:font-semibold [&_table]:block [&_table]:overflow-x-auto [&_:is(td,th)]:pr-3 [&_:is(td,th)]:text-left [&_ul]:list-disc";

const Prose = memo(({ text }: { text: string }) => (
  <div className={PROSE}>
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noreferrer">
            {children} {!isSettings(href) && <bdi>({siteOf(href)})</bdi>}
          </a>
        ),
        // The text comes from a model: a picture in it could call out to any address.
        img: ({ alt }) => <>{alt}</>,
      }}
    >
      {text}
    </Markdown>
  </div>
));

/** A film takes many steps. People see how far it is, and the steps only when they want to. */
function Film({ steps, turn }: { steps: Step[]; turn: Turn }) {
  const running = isActive(turn);
  const last = steps.findLast(({ phase }) => phase)!;
  const now = PHASES.indexOf(last.phase!);
  const isNew = steps.some(({ phase }) => phase === "Words");
  const isPart = (name: (typeof PHASES)[number], at: number) =>
    steps.some(({ phase }) => phase === name) ? at <= now : running && isNew && at > now;
  const why = [...new Set(steps.flatMap((step) => step.why ?? []))];
  const note = steps.findLast((step) => step.note)?.note;
  return (
    <div className="flex flex-col gap-2 text-sm text-text-2">
      <ol aria-label="The film" className="flex flex-col gap-1">
        {PHASES.map((name, at) => {
          if (!isPart(name, at)) return null;
          const isNow = at === now;
          const status =
            at < now || turn.status === "done" ? "done" : running ? "running" : "failed";
          return (
            <li
              key={name}
              aria-current={isNow && running ? "step" : undefined}
              className={cx("grid grid-cols-[16px_1fr] gap-2", at > now && "text-text-3")}
            >
              {at > now ? <span /> : <StepIcon status={status} open={running} />}
              {isNow && name === "Filming" && last.status === "running" ? last.text : name}
            </li>
          );
        })}
      </ol>
      {running && note && <p>{note}</p>}
      {why.map((text) => (
        <Why key={text}>{text}</Why>
      ))}
      <Steps steps={steps} open={false} folded />
    </div>
  );
}

function Steps({ steps, open, folded }: { steps: Step[]; open: boolean; folded?: boolean }) {
  const [shown, setShown] = useState(false);
  const failed = steps.filter((s) => s.status === "failed").length;
  const list = (
    <ul className="flex flex-col gap-1">
      {steps.map((step) => (
        <li key={step.id} className="grid grid-cols-[16px_1fr] gap-2 text-sm text-text-2">
          <StepIcon status={step.status} open={open} />
          <span className="break-words">
            {step.text}
            {step.status === "failed" && " did not work"}
            {step.status === "corrected" && ", tried again"}
            {step.status === "running" && <span className="sr-only"> (in progress)</span>}
            {step.why && <Why>{step.why}</Why>}
          </span>
        </li>
      ))}
    </ul>
  );
  if (!folded && (open || steps.length <= 4)) return list;
  const reasons = [...new Set(steps.flatMap((s) => s.why ?? []))];
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={shown}
        className="flex touch:min-h-11 items-center gap-2 self-start rounded-control text-sm text-text-2 hover:text-text-1"
        onClick={() => setShown(!shown)}
      >
        <ChevronRight size={14} className={shown ? "rotate-90" : ""} aria-hidden />
        {folded
          ? shown
            ? "Hide the steps"
            : "Show the steps"
          : `${steps.length} steps${failed ? `, ${failed} did not work` : ""}`}
      </button>
      {shown ? list : !folded && reasons.map((why) => <Why key={why}>{why}</Why>)}
    </div>
  );
}

/** What went wrong and what to do, with the way to Settings in it. */
const Why = ({ children }: { children: string }) => (
  <span className="block break-words text-sm text-text-1">
    <KeyMessage>{children}</KeyMessage>
  </span>
);

/** What was made for the plan, as soon as it was looked at. */
function Made({ ids }: { ids: string[] }) {
  const { data = [] } = useFiles();
  const files = data.filter((file) => ids.includes(file.id) && file.files.includes("thumb"));
  if (!files.length) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map(({ id, name }) => (
        <li key={id}>
          <img
            src={fileUrl(id, "thumb")}
            alt={name}
            title={name}
            className="h-28 rounded-control bg-bg-3"
          />
        </li>
      ))}
    </ul>
  );
}

function StepIcon({ status, open }: { status: Step["status"]; open: boolean }) {
  if (status === "running")
    return <LoaderCircle size={14} className="mt-px animate-spin" aria-hidden />;
  if (status === "corrected")
    return <RotateCcw size={14} className="mt-px text-text-3" aria-hidden />;
  // Until the answer ends, the model may still put it right.
  if (status === "failed")
    return (
      <CircleAlert
        size={14}
        className={cx("mt-px", open ? "text-text-3" : "text-warn")}
        aria-hidden
      />
    );
  return <Check size={14} className="mt-px text-ok" aria-hidden />;
}

function Summary({ turn, edits, actions }: Props) {
  const mark = useMarkEdit();
  const [all, setAll] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const kept = standing(edits);
  const shown = all ? edits : edits.slice(0, 6);
  return (
    <section aria-label="What changed" className="border-t border-bg-3 pt-2">
      <h3 ref={heading} tabIndex={-1} className="mb-1 self-start rounded-clip font-semibold">
        {countChanges(edits.length)}
        {!kept.length && ", undone"}
      </h3>
      <ul className="flex flex-col text-sm text-text-2">
        {shown.map((edit) => (
          <li key={edit.revision}>
            {edit.undone ? (
              <s className="block py-0.5 text-text-3">{edit.label}</s>
            ) : (
              <button
                type="button"
                title="Show on the timeline"
                className="-mx-1.5 w-[calc(100%+12px)] rounded-control px-1.5 py-0.5 touch:min-h-11 text-left hover:bg-bg-3 hover:text-text-1"
                onClick={() => mark(edit)}
              >
                {edit.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      {edits.length > shown.length && (
        <Button look="quiet" size="sm" className="-ml-2" onClick={() => setAll(true)}>
          Show {edits.length - shown.length} more
        </Button>
      )}
      {kept.length > 0 && (
        <Button
          size="sm"
          className="mt-2"
          onClick={async () => {
            // The button goes away, so the focus moves to what says the result.
            if (await actions.undo(turn)) heading.current?.focus();
          }}
        >
          Undo this turn
        </Button>
      )}
    </section>
  );
}

function Proposal({ turn, actions }: Props) {
  const mark = useMarkOps();
  const { status, labels, ops } = turn.proposal!;
  if (status === "applied") return null;
  const open = status === "open";
  return (
    <section aria-label="Suggested changes" className="border-t border-bg-3 pt-2">
      <h3 className="mb-1 font-semibold">
        {open ? `${countChanges(labels.length)} suggested` : "Suggestion dismissed"}
      </h3>
      <ul className="flex flex-col text-sm text-text-2">
        {labels.map((label, i) => (
          <li key={i} className={`py-0.5 ${open ? "" : "text-text-3"}`}>
            {label}
          </li>
        ))}
      </ul>
      {open && (
        <div className="mt-2 flex gap-2">
          <Button size="sm" look="primary" onClick={() => actions.decide(turn, true)}>
            Apply
          </Button>
          <Button size="sm" onClick={() => actions.decide(turn, false)}>
            Dismiss
          </Button>
          <Button size="sm" look="quiet" onClick={() => mark(ops)}>
            Show clips
          </Button>
        </div>
      )}
    </section>
  );
}

function Ending({ turn, edits, last, actions }: Props) {
  const elapsed = useElapsed(turn);
  const time = turn.durationMs ?? (isActive(turn) ? elapsed : null);
  const unpriced = turn.onSubscription ? "on your subscription" : "cost not known";
  const unknown = turn.status === "done" ? unpriced : null;
  const cost = turn.costUsd === null ? unknown : dollars(turn.costUsd);
  const facts = [time !== null && lasted(time), cost].filter(Boolean).join(", ");
  const spent = turn.retried && turn.costUsd !== null ? `This try: ${facts}` : facts;
  if (isActive(turn)) {
    return (
      <Line text={facts}>
        <Button size="sm" onClick={() => actions.stop(turn)}>
          Stop
        </Button>
      </Line>
    );
  }
  if (turn.status === "done") {
    return (
      <>
        {last && turn.waitsFor.length > 0 && <Waiting turn={turn} actions={actions} />}
        <Line text={spent} />
      </>
    );
  }
  const failed = turn.status === "failed";
  const settings = [
    "no_key",
    "bad_key",
    "bad_token",
    "signed_out",
    "unreadable_key",
    "platform_limit",
  ].includes(turn.errorCode ?? "");
  // Codex takes no token, so nothing in Settings signs it in.
  const fixedThere =
    settings && (turn.errorCode !== "signed_out" || saysSettings(turn.error ?? ""));
  return (
    <>
      <p role="status" className="grid grid-cols-[16px_1fr] gap-2 text-sm">
        <CircleAlert
          size={14}
          className={`mt-px ${failed ? "text-danger" : "text-text-3"}`}
          aria-hidden
        />
        <span>
          {failed ? (turn.error ?? "Something went wrong. Try again.") : "Stopped."}
          {standing(edits).length > 0 &&
            ` The changes above were kept.${last ? " Trying again undoes them first." : ""}`}
        </span>
      </p>
      <Line text={spent}>
        {fixedThere && (
          <Button size="sm" look="primary" onClick={() => actions.openSettings(turn.error ?? "")}>
            Open Settings
          </Button>
        )}
        {last && (
          <Button size="sm" onClick={() => actions.retry(turn)}>
            Try again
          </Button>
        )}
      </Line>
    </>
  );
}

/** Under an answer that is done, while files for the plan are being made. */
function Waiting({ turn, actions }: Pick<Props, "turn" | "actions">) {
  const { data = [] } = useFiles();
  const files = data.filter((file) => turn.waitsFor.includes(file.id));
  return (
    <div className="flex items-center gap-2 text-sm text-text-2">
      <LoaderCircle size={14} className="flex-none animate-spin" aria-hidden />
      <p role="status" className="flex-1">
        {beingMade(turn.waitsFor.length, files)}
      </p>
      <Button size="sm" onClick={() => actions.stop(turn)}>
        Stop
      </Button>
    </div>
  );
}

const Line = ({ text, children }: { text: string; children?: ReactNode }) => (
  <div className="flex min-h-6 items-center gap-2 text-sm text-text-3">
    <span className="flex-1 tabular-nums">{text}</span>
    {children}
  </div>
);

function useElapsed(turn: Turn) {
  const [now, setNow] = useState(Date.now);
  const active = isActive(turn);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now - Date.parse(turn.startedAt);
}
