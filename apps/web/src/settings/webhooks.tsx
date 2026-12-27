import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { ago } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Field } from "../ui/field.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { toast } from "../ui/toast.tsx";
import { Confirm, CopyText, Facts, Loaded, Problem, Rows, Section, TextLink } from "./parts.tsx";

const EVENTS = [
  { value: "export.finished", label: "An export has finished" },
  { value: "run.finished", label: "A whole video is ready" },
] as const;
type Event = (typeof EVENTS)[number]["value"];

const getWebhooks = () => read(api.webhooks.$get());
type Webhook = Awaited<ReturnType<typeof getWebhooks>>[number];

export function Webhooks() {
  const queries = useQueryClient();
  const webhooks = useQuery({ queryKey: ["webhooks"], queryFn: getWebhooks });
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const refresh = () => void queries.invalidateQueries({ queryKey: ["webhooks"] });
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
      intro="Picassio sends a message to your server when slow work has finished."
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
  const { id, url, events, lastSentAt, lastError } = webhook;
  const queries = useQueryClient();
  const [asking, setAsking] = useState(false);
  const test = useMutation({
    mutationFn: () => read(api.webhooks[":id"].test.$post({ param: { id } })),
    onError: (error) => toast(error.message, { kind: "error" }),
  });
  const remove = useMutation({
    mutationFn: () => read(api.webhooks[":id"].$delete({ param: { id } })),
    onSuccess: () => queries.invalidateQueries({ queryKey: ["webhooks"] }),
  });
  return (
    <li className="flex items-center gap-2 py-3">
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="truncate font-medium" title={url}>
          {url}
        </p>
        <Facts>
          {EVENTS.map((e) => events.includes(e.value) && <span key={e.value}>{e.label}</span>)}
          {!lastSentAt && <span>Nothing sent yet</span>}
          {lastSentAt && !lastError && <span className="text-ok">Received {ago(lastSentAt)}</span>}
        </Facts>
        {lastSentAt && lastError && (
          <p className="text-danger text-sm">
            {lastError} Last tried {ago(lastSentAt)}.
          </p>
        )}
      </div>
      <Button size="sm" busy={test.isPending} onClick={() => test.mutate()}>
        Send a test
      </Button>
      <IconButton label={`Delete ${url}`} onClick={() => setAsking(true)}>
        <Trash2 />
      </IconButton>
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

function NewWebhookDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const queries = useQueryClient();
  const create = useMutation({
    // The answer holds the secret, so forget it as soon as it is off the screen.
    gcTime: 0,
    mutationFn: (json: { url: string; events: Event[] }) => read(api.webhooks.$post({ json })),
    onSuccess: () => queries.invalidateQueries({ queryKey: ["webhooks"] }),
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
