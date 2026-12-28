import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { api, read } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { LimitsBars } from "../ui/limits.tsx";
import { Confirm, CopyText, Section } from "./parts.tsx";

const { token: address } = api.connections;

/** The person's own token for Claude Code. Shown only where the server runs programs. */
export function ProgramToken() {
  const queries = useQueryClient();
  const { data } = useQuery({
    queryKey: ["program-token"],
    queryFn: () => read(address.$get()),
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [said, setSaid] = useState<{ text: string; wrong?: boolean } | null>(null);
  const edit = useRef<HTMLButtonElement>(null);
  if (!data?.token) return null;
  const { saved, problem, limits } = data.token;

  // The chat's list of models says whether it can answer.
  const reload = () => queries.invalidateQueries();
  const attempt = async (task: () => Promise<string>) => {
    setBusy(true);
    setSaid(null);
    try {
      setSaid({ text: await task() });
    } catch (error) {
      setSaid({ text: (error as Error).message, wrong: true });
    }
    await reload();
    setBusy(false);
  };
  const check = () =>
    attempt(async () => (await read(address.test.$post())).note ?? "Your token works.");
  const remove = async () => {
    setRemoving(false);
    await attempt(async () => {
      await read(address.$delete());
      return "Token removed.";
    });
    edit.current?.focus();
  };

  return (
    <Section
      title="Claude Code in the chat"
      intro="Use your own Claude subscription to answer in the chat. Add a token here, then pick Claude Code as the model."
    >
      <div className="flex items-start gap-x-4 gap-y-3 border-line border-y py-4 max-md:flex-col">
        <div className="grid flex-1 gap-0.5">
          <p>
            {saved
              ? `Your token ends in ${saved.lastFour}.`
              : "No token yet. Claude Code uses the sign-in of the computer that runs Picassio."}
          </p>
          {saved?.checkedAt && (
            <p className="text-sm text-text-2">Checked {ago(saved.checkedAt)}.</p>
          )}
          {limits && <LimitsBars limits={limits} />}
          {problem && !said && <p className="text-sm text-warn">{problem}</p>}
          <p role="status" className={said?.wrong ? "text-danger text-sm" : "text-sm"}>
            {busy ? "Asking Claude Code. This can take a minute." : said?.text}
          </p>
        </div>
        <div className="flex gap-2">
          {saved && (
            <>
              <Button busy={busy} aria-label="Check the token" onClick={check}>
                Check
              </Button>
              <Button
                look="danger"
                disabled={busy}
                aria-label="Remove the token"
                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            </>
          )}
          <Button ref={edit} aria-expanded={open} onClick={() => setOpen(!open)}>
            {saved ? "Replace" : "Add token"}
          </Button>
        </div>
      </div>
      {open && (
        <TokenForm
          onSaved={reload}
          onClose={(done) => {
            setOpen(false);
            edit.current?.focus();
            if (done) setSaid({ text: done });
          }}
        />
      )}
      <Confirm
        open={removing}
        title="Remove your token?"
        text="Claude Code then uses the sign-in of the computer that runs Picassio, if it has one."
        action="Remove token"
        busy={false}
        error={null}
        onConfirm={remove}
        onClose={() => setRemoving(false)}
      />
    </Section>
  );
}

interface FormProps {
  onSaved(): Promise<void>;
  /** `done` says what was saved. */
  onClose(done?: string): void;
}

/** As in the form for a key, the token stays in its field and nowhere else. */
function TokenForm({ onSaved, onClose }: FormProps) {
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const field = () => form.current?.elements.namedItem("token") as HTMLInputElement | null;
  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>("[name=token]")?.focus();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const token = field()?.value.trim();
    setWrong(token ? null : "Paste the token here.");
    if (!token) return field()?.focus();
    setBusy(true);
    try {
      const { note } = await read(address.$put({ json: { token } }));
      await onSaved();
      onClose(`Token checked and saved. ${note ?? ""}`);
    } catch (error) {
      setBusy(false);
      setWrong((error as Error).message);
      field()?.focus();
    }
  };
  return (
    <form
      ref={form}
      noValidate
      aria-label="Token for Claude Code"
      onSubmit={submit}
      className="grid max-w-120 gap-4 rounded-control bg-bg-0 p-4"
    >
      <div className="grid gap-2">
        <p>On any computer with Claude Code, run this in a terminal and sign in:</p>
        <CopyText label="command" text="claude setup-token" />
      </div>
      <Field
        label="Token"
        error={wrong}
        hint="Paste what it prints at the end. It is stored encrypted, never shown again, and given only to Claude Code for your own messages."
      >
        <Input
          size="lg"
          name="token"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
        />
      </Field>
      <p role="status" className="text-sm text-text-2">
        {busy
          ? "Asking Claude Code. This can take a minute."
          : "Checking asks Claude Code one short question, which uses a little of your subscription."}
      </p>
      <div className="flex gap-2">
        <Button type="submit" look="primary" busy={busy}>
          Check and save
        </Button>
        <Button look="quiet" disabled={busy} onClick={() => onClose()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
