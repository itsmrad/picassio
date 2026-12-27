import { ArrowUp, X } from "lucide-react";
import { type RefObject, useState } from "react";
import { useEditor } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { AttachMenu, useAttachmentName } from "./attach.tsx";
import { Picker } from "./picker.tsx";
import type { Engine } from "./server.ts";
import type { Attachment, Mode, NewTurn } from "./types.ts";
import { dollars } from "./words.ts";

interface Props {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  onText(text: string): void;
  busy: boolean;
  engines: Engine[];
  model: string | undefined;
  onModel(id: string): void;
  mode: Mode;
  onMode(mode: Mode): void;
  /** Resolves to false when it could not be sent. */
  onSend(input: NewTurn): Promise<boolean>;
}

const NOTES: Record<Engine["tier"], string> = {
  strong: "For long or difficult edits.",
  balanced: "Good for most edits.",
  fast: "For quick, simple edits.",
};

const usualCost = (usd: number) => (usd < 0.001 ? dollars(usd) : `about ${dollars(usd)}`);

/** Where a request is written. The clips selected on the timeline go with it unless removed. */
export function Composer(props: Props) {
  const { field, text, onText, busy, engines, model, mode, onSend } = props;
  const nameOf = useAttachmentName();
  const selection = useEditor((s) => s.selection);
  const [added, setAdded] = useState<Attachment[]>([]);
  const [ignored, setIgnored] = useState<string[] | null>(null);
  const [sending, setSending] = useState(false);

  const selected: Attachment[] =
    selection.length && selection !== ignored ? [{ type: "clips", clipIds: selection }] : [];
  const attachments = [...selected, ...added];

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const sent = await onSend({ text: text.trim(), attachments, mode, model });
    setSending(false);
    if (!sent) return;
    onText("");
    setAdded([]);
    field.current?.focus();
  };

  return (
    <form
      className="m-3 flex flex-none flex-col gap-1 rounded-dialog border border-line-control bg-bg-2 p-2 focus-within:border-focus"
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
                  className="grid size-6 flex-none place-items-center rounded-control hover:text-text-1"
                  onClick={() =>
                    a.type === "clips"
                      ? setIgnored(selection)
                      : setAdded(added.filter((other) => other !== a))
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
        className="field-sizing-content block max-h-40 w-full resize-none bg-transparent px-0.5 outline-none placeholder:text-text-3"
        value={text}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void send();
        }}
      />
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
            note: NOTES[e.tier],
            aside: usualCost(e.typicalUsd),
          }))}
        />
        <span className="flex-1" />
        <AttachMenu onAdd={(a) => setAdded((was) => [...was, a])} />
        <Button
          type="submit"
          look="primary"
          aria-label={busy ? "Send, starts next" : "Send"}
          disabled={!text.trim() || sending}
          className="w-7 px-0"
        >
          <ArrowUp aria-hidden />
        </Button>
      </div>
    </form>
  );
}
