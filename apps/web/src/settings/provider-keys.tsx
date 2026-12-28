import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type ApiError, api, read } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { Textarea } from "../ui/textarea.tsx";
import type { Provider } from "./key-link.tsx";
import { useUsage } from "./spending.tsx";

const GOOD_FOR: Record<string, string> = {
  anthropic: "Claude models for the chat.",
  openai: "GPT models for the chat, and pictures.",
  google: "Gemini models for the chat, and pictures.",
  openrouter: "Models of many companies for the chat, with one key.",
  custom: "Any service for the chat that answers in OpenAI's format.",
  fal: "Pictures, video clips, music and sound effects.",
  elevenlabs: "Voices, transcripts, music and sound effects.",
  sarvam: "Voices and transcripts in Indian languages.",
  pexels: "Free stock pictures and video clips.",
  pixabay: "Free stock pictures and video clips.",
};

/** The person's own keys. The address may end in a provider, such as #fal, to start with it. */
export function ProviderKeys() {
  const { data, error, refetch } = useQuery({
    queryKey: ["provider-keys"],
    queryFn: () => read(api.providers.$get()),
  });
  const [open, setOpen] = useState<string | null>(() => location.hash.slice(1));
  return (
    // `relative` keeps what only screen readers see inside the part of the page that scrolls.
    <section className="relative grid gap-4">
      <div className="grid gap-1 text-pretty">
        <h2 className="font-semibold">Your keys</h2>
        <p className="text-text-2">
          AI models run at other companies. With a key from one of them you pay that company
          directly. You need only the keys for what you want to make.
        </p>
        <p className="text-text-2">
          Without any key you can still edit, add graphics and the music and effects in the library,
          import subtitles, and export.
        </p>
      </div>
      {data ? (
        <ul aria-label="Your keys" className="divide-y divide-line border-line border-y">
          {data.map((provider) => (
            <Row
              key={provider.id}
              provider={provider}
              open={open === provider.id}
              onOpen={(on) => setOpen(on ? provider.id : null)}
            />
          ))}
        </ul>
      ) : error ? (
        <EmptyState
          title="Your keys did not load"
          hint={error.message}
          action={<Button onClick={() => refetch()}>Try again</Button>}
        />
      ) : (
        <p role="status" className="text-text-2">
          Loading your keys
        </p>
      )}
    </section>
  );
}

interface RowProps {
  provider: Provider;
  open: boolean;
  onOpen(open: boolean): void;
}

function Row({ provider, open, onOpen }: RowProps) {
  const queries = useQueryClient();
  const { id, label, saved } = provider;
  const used = useSharedUse(id);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [said, setSaid] = useState<{ text: string; wrong?: boolean } | null>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const param = { id };

  // What a key opens is listed in many places.
  const reload = () => queries.invalidateQueries();
  const attempt = async (task: () => Promise<string>) => {
    setBusy(true);
    setSaid(null);
    try {
      setSaid({ text: await task() });
    } catch (error) {
      setSaid({ text: explain(error as ApiError, label), wrong: true });
    }
    setBusy(false);
  };
  const check = () =>
    attempt(async () => {
      const { note } = await read(api.providers[":id"].test.$post({ param }));
      await reload();
      return `This key works. ${note ?? ""}`;
    });
  const remove = async () => {
    setRemoving(false);
    await attempt(async () => {
      await read(api.providers[":id"].key.$delete({ param }));
      await reload();
      return "Key removed.";
    });
    edit.current?.focus();
  };

  return (
    <li className="grid gap-3 py-4">
      <div className={cx("flex items-start gap-x-4 gap-y-3", saved && "max-md:flex-col")}>
        <div className="grid flex-1 gap-0.5">
          <h3 className="font-medium">{label}</h3>
          <p className="text-text-2">{GOOD_FOR[id]}</p>
          <State provider={provider} />
          <p role="status" className={said?.wrong ? "text-danger text-sm" : "text-sm"}>
            {said?.text}
          </p>
        </div>
        <div className="flex gap-2">
          {saved && (
            <>
              <Button busy={busy} aria-label={`Check the key for ${label}`} onClick={check}>
                Check
              </Button>
              <Button
                look="danger"
                disabled={busy}
                aria-label={`Remove the key for ${label}`}
                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            </>
          )}
          <Button
            ref={edit}
            aria-expanded={open}
            aria-label={saved ? `Replace the key for ${label}` : `Add key for ${label}`}
            onClick={() => onOpen(!open)}
          >
            {saved ? "Replace" : "Add key"}
          </Button>
        </div>
      </div>
      {open && (
        <KeyForm
          provider={provider}
          onClose={(done) => {
            onOpen(false);
            edit.current?.focus();
            if (done) setSaid({ text: done });
          }}
          onSaved={reload}
        />
      )}
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Remove your key for ${label}?`}
        description={
          provider.shared && used < 1
            ? "This server's shared key is used from now on."
            : "What needs it stops working until you add a key again."
        }
        footer={
          <>
            <Button onClick={() => setRemoving(false)}>Cancel</Button>
            <Button look="danger" onClick={remove}>
              Remove key
            </Button>
          </>
        }
      />
    </li>
  );
}

/** How much of the limit on this server's own key is spent: 0 to 1. */
const useSharedUse = (id: string) =>
  useUsage().data?.serverKeys.find((key) => key.provider === id)?.usedShare ?? 0;

function State({ provider: { id, saved, shared } }: { provider: Provider }) {
  const used = useSharedUse(id);
  if (saved) {
    const which = saved.lastFour ? `Your key ends in ${saved.lastFour}.` : "Your key is saved.";
    return (
      <p className="text-sm text-text-2">
        {which} {saved.checkedAt && `Checked ${ago(saved.checkedAt)}.`}
        {saved.models && ` Models: ${saved.models.map((m) => m.name).join(", ")}.`}
      </p>
    );
  }
  if (!shared) return null;
  return used >= 1 ? (
    <p className="text-sm text-warn">This server's shared key is used up. Add your own to go on.</p>
  ) : (
    <p className="text-sm text-text-2">
      Ready to use. This server shares a key
      {used > 0 && `, and ${Math.round(used * 100)}% of its limit is spent`}.
    </p>
  );
}

const LOOKS_LIKE_A_KEY = /^[\x21-\x7e]{1,500}$/;
/** What the server takes. */
const MOST = { address: 500, models: 50, name: 200 };

interface FormProps {
  provider: Provider;
  onSaved(): Promise<void>;
  /** `done` says what was saved. */
  onClose(done?: string): void;
}

/**
 * The key stays in its field and nowhere else: not in state, and not in a query or mutation, which
 * would remember it. The field goes away once the key is saved.
 */
function KeyForm({ provider, onSaved, onClose }: FormProps) {
  const { id, label, keyUrl, saved } = provider;
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<{ field: "key" | "baseUrl" | "models"; text: string }>();
  const own = id === "custom";

  useEffect(() => {
    form.current?.querySelector("input")?.focus({ preventScroll: true });
    // Who follows a link to this key looks for it. Who opened it here is already looking at it.
    const linked = location.hash === `#${id}`;
    form.current?.scrollIntoView({ block: linked ? "center" : "nearest" });
  }, [id]);
  const refuse = (field: "key" | "baseUrl" | "models", text: string) => {
    setWrong({ field, text });
    (form.current?.elements.namedItem(field) as HTMLElement | null)?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = new FormData(event.currentTarget);
    const text = (name: string) => String(typed.get(name) ?? "").trim();
    const baseUrl = text("baseUrl");
    const names = [
      ...new Set(
        text("models")
          .split(/[\n,]/)
          .map((n) => n.trim()),
      ),
    ].filter(Boolean);
    if (own && !URL.canParse(baseUrl))
      return refuse("baseUrl", "Enter the whole address, starting with https://.");
    if (baseUrl.length > MOST.address)
      return refuse("baseUrl", `Use an address of at most ${MOST.address} letters.`);
    if (!text("key")) return refuse("key", "Paste the key here.");
    if (!LOOKS_LIKE_A_KEY.test(text("key")))
      return refuse("key", "This does not look like a key. Copy it again, without spaces.");
    if (own && !names.length) return refuse("models", "Enter the name of at least one model.");
    if (names.length > MOST.models) return refuse("models", `Enter at most ${MOST.models} models.`);
    if (names.some((name) => name.length > MOST.name))
      return refuse("models", `Use names of at most ${MOST.name} letters, one on each line.`);

    setBusy(true);
    setWrong(undefined);
    const models = names.map((name) => saved?.models?.find((m) => m.name === name) ?? { name });
    const json = { key: text("key"), ...(own && { baseUrl, models }) };
    try {
      const { note } = await read(api.providers[":id"].key.$put({ param: { id }, json }));
      await onSaved();
      onClose(`Key checked and saved. ${note ?? ""}`);
    } catch (error) {
      setBusy(false);
      const problem = error as ApiError;
      refuse(own && problem.code !== "bad_key" ? "baseUrl" : "key", explain(problem, label));
    }
  };
  const problem = (field: string) => (wrong?.field === field ? wrong.text : null);
  return (
    <form
      ref={form}
      noValidate
      aria-label={`Key for ${label}`}
      onSubmit={submit}
      className="grid max-w-120 gap-4 rounded-control bg-bg-0 p-4"
    >
      {own && (
        <Field label="Address" error={problem("baseUrl")}>
          <Input
            size="lg"
            name="baseUrl"
            type="url"
            placeholder="https://example.com/v1"
            defaultValue={saved?.baseUrl ?? ""}
          />
        </Field>
      )}
      <Field
        label="Key"
        error={problem("key")}
        hint={
          keyUrl ? (
            <>
              <a
                href={keyUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-text-1 underline underline-offset-2 hover:no-underline"
              >
                Get a key from {label}
                <span className="sr-only"> (opens a new tab)</span>
              </a>
              , then paste it here. It is stored encrypted and never shown again.
            </>
          ) : (
            "It is stored encrypted and never shown again."
          )
        }
      >
        <Input
          size="lg"
          name="key"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
        />
      </Field>
      {own && (
        <Field
          label="Model names"
          hint="One on each line, as the service writes them."
          error={problem("models")}
        >
          <Textarea
            name="models"
            className="max-h-40 min-h-16"
            defaultValue={saved?.models?.map((m) => m.name).join("\n")}
          />
        </Field>
      )}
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

/** The server sends people to this page. Here they need to know what to do on it. */
const explain = ({ code, message }: ApiError, label: string) =>
  code === "bad_key"
    ? `${label} did not accept this key. Copy all of it, or make a new one.`
    : message;
