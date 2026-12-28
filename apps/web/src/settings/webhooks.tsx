import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { ago } from "../lib/format.ts";
import { readAgain } from "../lib/queries.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { CopyText } from "../ui/copy-text.tsx";
import { cx } from "../ui/cx.ts";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Field } from "../ui/field.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { toast } from "../ui/toast.tsx";
import { Confirm, Facts, Loaded, Problem, Rows, Section, TextLink } from "./parts.tsx";

const EVENTS = [
  { value: "export.finished", label: "An export has finished", short: "Exports" },
  { value: "run.finished", label: "A whole video is ready", short: "Whole videos" },
  { value: "run.waiting", label: "A whole video waits for you", short: "Waiting for you" },
] as const;
type Event = (typeof EVENTS)[number]["value"];

const getWebhooks = () => read(api.webhooks.$get());
type Webhook = Awaited<ReturnType<typeof getWebhooks>>[number];

export function Webhooks() {
  const queries = useQueryClient();
  const webhooks = useQuery({ queryKey: ["webhooks"], queryFn: getWebhooks });
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const refresh = () => void readAgain(queries, ["webhooks"]);
    // Each message is a job of its own, so its events say when there is an answer.
    return listen(null, { job: (job) => job.type === "webhook.send" && refresh() }, refresh);
  }, [queries]);
  const add = (
    <Button look="primary" onClick={() => setAdding(true)}>
      Add a webhook
    </Button>
  );
  return (
    <Section
      title="Webhooks"
      intro="Picassio sends a message to your server when slow work has finished or waits for you."
      action={!!webhooks.data?.length && add}
    >
      <Loaded query={webhooks} what="webhooks">
        {(list) =>
          list.length ? (
            <Rows label="Webhooks">
              {list.map((webhook) => (
                <WebhookRow key={webhook.id} webhook={webhook} />
              ))}
            </Rows>
          ) : (
            <EmptyState
              className="py-12"
              title="No webhooks yet"
              hint="Add the address of your server to hear when a video is ready."
              action={add}
            />
          )
        }
      </Loaded>
      <p>
        <TextLink href="/docs/api#webhooks">
          What a message looks like, and how to check that it is ours
        </TextLink>
      </p>
      <NewWebhookDialog open={adding} onClose={() => setAdding(false)} />
    </Section>
  );
}

function WebhookRow({ webhook }: { webhook: Webhook }) {
  const { id, url, events, paused, lastSentAt, lastError } = webhook;
  const queries = useQueryClient();
  const refresh = () => readAgain(queries, ["webhooks"]);
  const onError = (error: Error) => toast(error.message, { kind: "error" });
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const pause = useMutation({
    mutationFn: (json: { paused: boolean }) =>
      read(api.webhooks[":id"].$patch({ param: { id }, json })),
    onSuccess: refresh,
    onError,
  });
  const test = useMutation({
    mutationFn: () => read(api.webhooks[":id"].test.$post({ param: { id } })),
    onSuccess: () => {
      setOpen(true);
      return refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => read(api.webhooks[":id"].$delete({ param: { id } })),
    onSuccess: refresh,
  });
  return (
    <li className="grid gap-2 py-3">
      <div className="flex items-start gap-2 max-md:flex-col">
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="font-medium wrap-anywhere">{url}</p>
          <Facts>
            {EVENTS.map((e) => events.includes(e.value) && <span key={e.value}>{e.short}</span>)}
          </Facts>
          <p className="text-sm">
            {paused ? (
              <span className="text-warn">Paused. News from now on is not sent.</span>
            ) : !lastSentAt ? (
              <span className="text-text-2">Nothing sent yet</span>
            ) : lastError ? (
              <span className="text-danger">
                {lastError} Last tried {ago(lastSentAt)}.
              </span>
            ) : (
              <span className="text-ok">Received {ago(lastSentAt)}</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            busy={test.isPending}
            aria-label={`Send a test to ${url}`}
            onClick={() => test.mutate()}
          >
            Send a test
          </Button>
          <Button
            size="sm"
            busy={pause.isPending}
            aria-label={`${paused ? "Resume" : "Pause"} ${url}`}
            onClick={() => pause.mutate({ paused: !paused })}
          >
            {paused ? "Resume" : "Pause"}
          </Button>
          <IconButton size="sm" label={`Delete ${url}`} onClick={() => setAsking(true)}>
            <Trash2 />
          </IconButton>
        </div>
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Last messages to ${url}`}
        onClick={() => setOpen(!open)}
        className="flex min-h-6 items-center gap-1 justify-self-start rounded-clip font-medium text-sm text-text-2 hover:text-text-1 touch:min-h-11"
      >
        <ChevronRight aria-hidden className={cx("size-3.5", open && "rotate-90")} />
        Last messages
      </button>
      {open && <Messages webhookId={id} />}
      <Confirm
        open={asking}
        title="Delete this webhook?"
        text={`Picassio stops sending messages to ${url}.`}
        action="Delete"
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate()}
        onClose={() => {
          setAsking(false);
          remove.reset();
        }}
      />
    </li>
  );
}

const NAMES = {
  test: "Test",
  "export.finished": "Export finished",
  "run.finished": "Whole video ready",
  "run.waiting": "Video waits for you",
};

const time = new Intl.DateTimeFormat("en", { timeStyle: "medium" });
const COLORS: Record<string, string> = {
  sent: "text-ok",
  waiting: "text-text-2",
  failed: "text-danger",
};
const outcome = ({ status, error }: { status: string; error: string | null }) => {
  if (status === "sent") return "Received";
  if (status === "failed") return error ?? "Your server did not answer.";
  return error ? `${error} We try again soon.` : "Sending";
};

function Messages({ webhookId: id }: { webhookId: string }) {
  const queries = useQueryClient();
  const messages = useQuery({
    // Under "webhooks", so that whatever reads those again reads these too.
    queryKey: ["webhooks", id, "messages"],
    queryFn: () => read(api.webhooks[":id"].deliveries.$get({ param: { id } })),
  });
  const again = useMutation({
    mutationFn: (deliveryId: string) =>
      read(
        api.webhooks[":id"].deliveries[":deliveryId"].retry.$post({ param: { id, deliveryId } }),
      ),
    onSuccess: () => readAgain(queries, ["webhooks"]),
    onError: (error) => toast(error.message, { kind: "error" }),
  });
  const last = messages.data?.[0];
  return (
    <>
      {/* The answer comes a while after the press. The time tells two of the same apart. */}
      <p role="status" className="sr-only">
        {last && `${NAMES[last.event]}, ${time.format(new Date(last.createdAt))}: ${outcome(last)}`}
      </p>
      <Loaded query={messages} what="messages">
        {(list) =>
          list.length ? (
            <ul aria-label="Last messages" className="grid gap-1 pl-4.5 text-sm">
              {list.map(({ id: messageId, event, status, error, createdAt }) => (
                <li key={messageId} className="flex min-h-6 items-center gap-3">
                  <span className="w-32 shrink-0">{NAMES[event]}</span>
                  <span className="w-24 shrink-0 text-text-2">{ago(createdAt)}</span>
                  <span className={cx("min-w-0 flex-1", COLORS[status])}>
                    {outcome({ status, error })}
                  </span>
                  {status === "failed" && (
                    <Button
                      size="sm"
                      busy={again.isPending && again.variables === messageId}
                      aria-label={`Try again: ${NAMES[event]}, ${ago(createdAt)}`}
                      onClick={() => again.mutate(messageId)}
                    >
                      Try again
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="pl-4.5 text-sm text-text-2">
              Nothing yet. Send a test to see if your server answers.
            </p>
          )
        }
      </Loaded>
    </>
  );
}

function NewWebhookDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const queries = useQueryClient();
  const create = useMutation({
    // The answer holds the secret, so forget it as soon as it is off the screen.
    gcTime: 0,
    mutationFn: (json: { url: string; events: Event[] }) => read(api.webhooks.$post({ json })),
    onSuccess: () => readAgain(queries, ["webhooks"]),
  });
  const close = () => {
    onClose();
    create.reset();
  };
  if (create.data) {
    return (
      <Dialog
        open={open}
        title="Copy the secret now"
        description="Your server needs it to check that a message is from Picassio. You cannot see it again."
        width={520}
        footer={
          <Button look="primary" onClick={close}>
            Done
          </Button>
        }
      >
        <CopyText label="secret" text={create.data.secret} />
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onClose={close} title="Add a webhook" width={480}>
      <WebhookForm
        error={create.error}
        busy={create.isPending}
        onSubmit={(webhook) => create.mutate(webhook)}
      />
    </Dialog>
  );
}

interface FormProps {
  error: Error | null;
  busy: boolean;
  onSubmit(webhook: { url: string; events: Event[] }): void;
}

/** Mounted with the dialog, so that it always starts empty. */
function WebhookForm({ error, busy, onSubmit }: FormProps) {
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<Event[]>(EVENTS.map((e) => e.value));
  const [tried, setTried] = useState(false);
  const wrong = {
    url: URL.canParse(url.trim())
      ? null
      : "Write the whole address, such as https://example.com/news.",
    events: events.length ? null : "Choose at least one.",
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!wrong.url && !wrong.events) onSubmit({ url: url.trim(), events });
  };
  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <Field label="Address" error={tried ? wrong.url : null}>
        <Input
          autoFocus
          type="url"
          placeholder="https://example.com/news"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </Field>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 font-medium">Send a message when</legend>
        {EVENTS.map(({ value, label }) => (
          <Checkbox
            key={value}
            checked={events.includes(value)}
            onChange={(on) =>
              setEvents(on ? [...events, value] : events.filter((e) => e !== value))
            }
            label={label}
          />
        ))}
        {tried && wrong.events && (
          <p role="alert" className="text-danger text-sm">
            {wrong.events}
          </p>
        )}
      </fieldset>
      <Problem error={error} />
      <Button type="submit" look="primary" busy={busy} className="justify-self-end">
        Add webhook
      </Button>
    </form>
  );
}
