import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "wouter";
import { api, read } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useProjects } from "../pages/project-list.ts";
import { Button } from "../ui/button.tsx";
import { Checkbox } from "../ui/checkbox.tsx";
import { CopyText } from "../ui/copy-text.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { Select } from "../ui/select.tsx";
import { Confirm, Facts, Loaded, Problem, Rows, Section, TextLink } from "./parts.tsx";
import { day, dollars, readDollars } from "./words.ts";

const SCOPES = [
  { value: "read", label: "Read", hint: "See projects and files" },
  { value: "edit", label: "Edit", hint: "Change projects and add files" },
  { value: "generate", label: "Generate", hint: "Make things with AI, which costs money" },
  { value: "export", label: "Export", hint: "Save and share finished videos" },
] as const;
export type Scope = (typeof SCOPES)[number]["value"];

const DAYS = [
  { value: "never", label: "Never" },
  { value: "30", label: "In 30 days" },
  { value: "90", label: "In 90 days" },
  { value: "365", label: "In a year" },
];

const getKeys = () => read(api["api-keys"].$get());
type Key = Awaited<ReturnType<typeof getKeys>>[number];
type NewKey = Parameters<(typeof api)["api-keys"]["$post"]>[0]["json"];

/** The answer holds the key itself, so forget it as soon as it is off the screen. */
export function useCreateKey() {
  const queries = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (json: NewKey) => read(api["api-keys"].$post({ json })),
    onSuccess: () => queries.invalidateQueries({ queryKey: ["api-keys"] }),
  });
}

const example = (key: string) =>
  `curl ${location.origin}/api/v1/projects \\\n  --header "Authorization: Bearer ${key}"`;

export function ApiKeys() {
  const keys = useQuery({ queryKey: ["api-keys"], queryFn: getKeys });
  const [adding, setAdding] = useState(false);
  const add = (
    <Button look="primary" onClick={() => setAdding(true)}>
      Create a key
    </Button>
  );
  return (
    <>
      <Section
        title="API keys"
        intro={
          <>
            Let your own programs work with your projects. Make one key for each program. To add a
            key from an AI company, go to{" "}
            <Link
              href="/settings/your-keys"
              className="font-medium text-text-1 underline underline-offset-2 hover:no-underline"
            >
              Your keys
            </Link>
            .
          </>
        }
        action={!!keys.data?.length && add}
      >
        <Loaded query={keys} what="keys">
          {(list) =>
            list.length ? (
              <Rows label="API keys">
                {list.map((key) => (
                  <KeyRow key={key.id} apiKey={key} />
                ))}
              </Rows>
            ) : (
              <EmptyState
                className="py-12"
                title="No keys yet"
                hint="Create one to use Picassio from a script or another app."
                action={add}
              />
            )
          }
        </Loaded>
      </Section>
      <Section
        title="Try it"
        intro="This lists your projects. Put your key where it says YOUR_KEY."
      >
        <CopyText label="example" text={example("YOUR_KEY")} />
        <p>
          <TextLink href="/docs/api">See all calls</TextLink>
        </p>
      </Section>
      <NewKeyDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function KeyRow({ apiKey: key }: { apiKey: Key }) {
  const queries = useQueryClient();
  const projects = useProjects();
  const [asking, setAsking] = useState(false);
  const revoke = useMutation({
    mutationFn: () => read(api["api-keys"][":id"].$delete({ param: { id: key.id } })),
    onSuccess: () => queries.invalidateQueries({ queryKey: ["api-keys"] }),
  });
  const ended = !!key.expiresAt && new Date(key.expiresAt) <= new Date();
  const project = projects.data?.find((p) => p.id === key.projectId)?.name;
  return (
    <li className="flex items-center gap-4 py-3">
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="truncate font-medium">{key.name}</p>
        <Facts>
          <span className="font-mono">pcs_live_…{key.last4}</span>
          <span>
            {SCOPES.flatMap((s) => (key.scopes.includes(s.value) ? s.label : [])).join(", ")}
          </span>
          {key.projectId && <span>Only in {project ?? "one project"}</span>}
          {(key.monthlyLimitUsd !== null || key.spentUsd > 0) && (
            <span>
              {dollars(key.spentUsd)}
              {key.monthlyLimitUsd !== null && ` of ${dollars(key.monthlyLimitUsd)}`} this month
            </span>
          )}
          <span>{key.lastUsedAt ? `Used ${ago(key.lastUsedAt)}` : "Never used"}</span>
          {key.expiresAt && (
            <span className={ended ? "text-warn" : undefined}>
              {ended ? "Stopped working on" : "Works until"} {day(key.expiresAt)}
            </span>
          )}
        </Facts>
      </div>
      <Button size="sm" onClick={() => setAsking(true)} aria-label={`Revoke ${key.name}`}>
        Revoke
      </Button>
      <Confirm
        open={asking}
        title={`Revoke "${key.name}"?`}
        text="Programs that use this key stop working at once. You cannot bring it back."
        action="Revoke"
        busy={revoke.isPending}
        error={revoke.error}
        onConfirm={() => revoke.mutate()}
        onClose={() => {
          setAsking(false);
          revoke.reset();
        }}
      />
    </li>
  );
}

function NewKeyDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const create = useCreateKey();
  const close = () => {
    onClose();
    create.reset();
  };
  if (create.data) {
    const { key, scopes } = create.data;
    return (
      <Dialog
        open={open}
        title="Copy your key now"
        description="Keep it somewhere safe. You cannot see it again."
        width={520}
        footer={
          <Button look="primary" onClick={close}>
            Done
          </Button>
        }
      >
        <div className="grid gap-4">
          <CopyText label="key" text={key} />
          {scopes.includes("read") && (
            <div className="grid gap-1.5">
              <p className="font-medium">Try it in a terminal</p>
              <CopyText label="example" text={example(key)} />
            </div>
          )}
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onClose={close} title="Create a key" width={480}>
      <KeyForm create={create} />
    </Dialog>
  );
}

/** Mounted with the dialog, so that it always starts empty. */
function KeyForm({ create }: { create: ReturnType<typeof useCreateKey> }) {
  const projects = useProjects();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(["read", "edit"]);
  const [projectId, setProjectId] = useState("all");
  const [days, setDays] = useState("never");
  const [limit, setLimit] = useState("10");
  const [tried, setTried] = useState(false);

  const spends = scopes.includes("generate");
  const monthlyLimitUsd = spends ? readDollars(limit) : null;
  const wrong = {
    name: name.trim() ? null : "Give it a name, such as the program that will use it.",
    scopes: scopes.length ? null : "Choose at least one.",
    limit: monthlyLimitUsd === undefined ? "Write an amount up to 100000, such as 10." : null,
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (wrong.name || wrong.scopes || wrong.limit) return;
    create.mutate({
      name,
      scopes,
      projectId: projectId === "all" ? null : projectId,
      expiresAt:
        days === "never" ? null : new Date(Date.now() + Number(days) * 86_400_000).toISOString(),
      monthlyLimitUsd,
    });
  };
  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <Field label="Name" error={tried ? wrong.name : null}>
        <Input
          autoFocus
          maxLength={100}
          placeholder="Upload script"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 font-medium">What it may do</legend>
        {SCOPES.map(({ value, label, hint }) => (
          <Checkbox
            key={value}
            checked={scopes.includes(value)}
            onChange={(on) =>
              setScopes(on ? [...scopes, value] : scopes.filter((s) => s !== value))
            }
            label={
              <>
                {label} <span className="ml-1 text-text-2">{hint}</span>
              </>
            }
          />
        ))}
        {tried && wrong.scopes && (
          <p role="alert" className="text-danger text-sm">
            {wrong.scopes}
          </p>
        )}
      </fieldset>
      {spends && (
        <Field
          label="Most it may spend in a month, in dollars"
          hint="Leave it empty for no limit."
          error={tried ? wrong.limit : null}
        >
          <Input
            inputMode="decimal"
            className="max-w-32"
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
          />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <Field label="Projects">
          <Select
            label="Projects"
            value={projectId}
            onChange={setProjectId}
            options={[
              { value: "all", label: "All projects" },
              ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        </Field>
        <Field label="Stops working">
          <Select label="Stops working" value={days} onChange={setDays} options={DAYS} />
        </Field>
      </div>
      <Problem error={create.error} />
      <Button type="submit" look="primary" busy={create.isPending} className="justify-self-end">
        Create key
      </Button>
    </form>
  );
}
