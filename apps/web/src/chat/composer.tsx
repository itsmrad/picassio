import { ArrowUp, X } from "lucide-react";
import { type RefObject, useState } from "react";
import { useStore } from "zustand";
import { useEditor } from "../editor/store.ts";
import { KeyMessage, openKeys } from "../settings/key-link.tsx";
import { CopyText } from "../settings/parts.tsx";
import { Button } from "../ui/button.tsx";
import { LimitsLine } from "../ui/limits.tsx";
import { matches } from "../ui/shortcuts.ts";
import { AttachMenu, useAttachmentName } from "./attach.tsx";
import { Picker } from "./picker.tsx";
import type { Engine } from "./server.ts";
import type { ChatStore } from "./store.ts";
import type { Attachment, Mode } from "./types.ts";
import { dollars, tooLong, tooMany } from "./words.ts";

interface Props {
  chat: ChatStore;
  field: RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  onStop(): void;
  engines: Engine[];
  /** Another way to get answers, when none of them can answer. */
  hint: string | null;
  model: string | undefined;
  onModel(id: string): void;
  mode: Mode;
  onMode(mode: Mode): void;
}

const NOTES: Record<Engine["tier"], string> = {
  strong: "For long or difficult edits.",
  balanced: "Good for most edits.",
  fast: "For quick, simple edits.",
  own: "Runs on this computer, with your own subscription.",
};

/** Nobody has tried these with this app, so only say who runs them. */
const ELSEWHERE: Record<string, string> = {
  custom: "From your own service.",
  openrouter: "Through OpenRouter.",
};
const noteOn = ({ id, tier, note }: Engine) => note ?? ELSEWHERE[id.split("/")[0]!] ?? NOTES[tier];

function usualCost({ tier, typicalUsd: usd }: Engine) {
  if (tier === "own") return "your plan";
  if (usd === null) return "price not known";
  return usd < 0.001 ? dollars(usd) : `about ${dollars(usd)}`;
}

/** Where a request is written. The clips selected on the timeline go with it unless removed. */
export function Composer(props: Props) {
  const { chat, field, busy, engines, hint, model, mode } = props;
  const { text, added } = useStore(chat, (s) => s.draft);
  const { write, sendDraft } = chat.getState();
  const nameOf = useAttachmentName();
  const selection = useEditor((s) => s.selection);
  const [ignored, setIgnored] = useState<string[] | null>(null);
  const [sending, setSending] = useState(false);

  const selected: Attachment[] =
    selection.length && selection !== ignored ? [{ type: "clips", clipIds: selection }] : [];
  const attachments = [...selected, ...added];
  const problem = tooLong(text) ?? tooMany(attachments);
  const { unavailable, command } = engines.find((e) => e.id === model) ?? {};
  const nobody = engines.every((e) => e.unavailable);
  // It has a command only when it is not installed or not signed in, not when its plan is used up.
  const unlinked = nobody && !!engines.find((e) => e.id === "local/claude-code")?.command;
  // Only Claude Code says how much is left.
  const own = engines.find((e) => e.id === model && e.note && e.tier === "own" && !e.unavailable);

  const send = async () => {
    if (!text.trim() || problem || sending) return;
    setSending(true);
    const sent = await sendDraft({ text: text.trim(), attachments, mode, model });
    setSending(false);
    if (sent) field.current?.focus();
  };

  return (
    <form
      className="m-3 flex flex-none flex-col gap-1 rounded-dialog border border-line-control bg-bg-2 p-2 has-[textarea:focus]:outline-2 has-[textarea:focus]:outline-focus"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {attachments.length > 0 && (
        <ul aria-label="Goes with the message" className="flex flex-wrap gap-1">
          {attachments.map((a) => {
            const name = nameOf(a);
            return (
              <li
                key={JSON.stringify(a)}
                className="flex max-w-full items-center rounded-control bg-bg-3 pl-2 text-sm text-text-2"
              >
                <span className="truncate">{name}</span>
                <button
                  type="button"
                  aria-label={`Leave out ${name}`}
                  className="grid size-6 touch:size-11 flex-none place-items-center rounded-control hover:text-text-1"
                  onClick={() =>
                    a.type === "clips"
                      ? setIgnored(selection)
                      : write({ added: added.filter((other) => other !== a) })
                  }
                >
                  <X size={12} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <textarea
        ref={field}
        aria-label="Message"
        placeholder={busy ? "Add another request, it starts next" : "Describe a change"}
        rows={2}
        className="field-sizing-content block max-h-40 touch:min-h-11 touch:text-lg w-full resize-none bg-transparent px-0.5 outline-none placeholder:text-text-3"
        value={text}
        onChange={(e) => write({ text: e.target.value })}
        onKeyDown={(e) => {
          if (busy && matches("mod+.", e.nativeEvent)) {
            e.preventDefault();
            return props.onStop();
          }
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void send();
        }}
      />
      {problem && (
        <p role="status" className="px-0.5 text-danger text-sm">
          {problem}
        </p>
      )}
      {unlinked ? (
        <div className="grid justify-items-start gap-2 px-0.5 pb-1 text-sm">
          <p role="status">
            Link your Claude first. It draws your film on the plan you already pay for.
          </p>
          <Button look="primary" onClick={() => openKeys("Claude Code")}>
            Link your Claude
          </Button>
        </div>
      ) : (
        unavailable && (
          <p role="status" className="px-0.5 text-sm text-warn">
            {nobody && hint ? (
              <KeyMessage>{hint}</KeyMessage>
            ) : (
              <>
                This model cannot answer now. <KeyMessage>{unavailable}</KeyMessage>
              </>
            )}
          </p>
        )
      )}
      {command && !unlinked && <CopyText label="command" text={command} />}
      <div className="flex items-center gap-0.5">
        <Picker
          label="How to work"
          value={mode}
          onChange={(value) => props.onMode(value as Mode)}
          options={[
            { value: "edit", label: "Edit", note: "Changes the project. You can undo it." },
            { value: "propose", label: "Suggest", note: "Shows the changes before making them." },
          ]}
        />
        <Picker
          label="Model"
          value={model}
          onChange={props.onModel}
          options={engines.map((e) => ({
            value: e.id,
            label: e.label,
            note: noteOn(e),
            problem: e.unavailable ?? undefined,
            // One that cannot answer now can be picked, because the answer then leads to Settings.
            aside: usualCost(e),
          }))}
        />
        <span className="flex-1" />
        <AttachMenu onAdd={(a) => write({ added: [...chat.getState().draft.added, a] })} />
        <Button
          type="submit"
          look="primary"
          aria-label={busy ? "Send, starts next" : "Send"}
          disabled={!text.trim() || !!problem || sending}
          className="w-7 px-0 touch:w-11"
        >
          <ArrowUp aria-hidden />
        </Button>
      </div>
      {own && <LimitsLine limits={own.limits} />}
    </form>
  );
}
