import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { type FormEvent, useState } from "react";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { Loaded, Problem, Section } from "./parts.tsx";
import { dollars, readDollars } from "./words.ts";

type Limits = InferResponseType<(typeof api)["usage-limits"]["$get"]>;
type Choice = Limits["choice"];
type Level = Choice["program"]["level"];
type Counts = Choice["program"]["own"];
type Amounts = Choice["money"]["own"];

const LEVELS = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "unlimited", label: "Unlimited" },
  { value: "own", label: "Own" },
] as const satisfies { value: Level; label: string }[];

const COUNTS = [
  { key: "steps", label: "Steps in one answer" },
  { key: "answers", label: "Answers at the same time" },
  { key: "exports", label: "Exports from one message" },
  { key: "waiting", label: "Things being made at the same time" },
  { key: "perMinute", label: "Requests a minute to make or export" },
] as const satisfies { key: keyof Counts; label: string }[];
const AMOUNTS = [
  { key: "perMessage", label: "For one message" },
  { key: "perMonth", label: "For one month, on your own keys" },
] as const satisfies { key: keyof Amounts; label: string }[];

/** A whole number from 1. null when empty, which means no limit, undefined when it is not one. */
export function readCount(text: string): number | null | undefined {
  const typed = text.trim();
  if (!typed) return null;
  return /^[1-9]\d{0,5}$/.test(typed) ? Number(typed) : undefined;
}
const countWords = (most: number | null) => (most === null ? "No limit" : String(most));
const moneyWords = (most: number | null) => (most === null ? "No limit" : dollars(most));

/** How much an answer may use before it stops. */
export function UsageLimits() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["usage-limits"],
    queryFn: () => read(api["usage-limits"].$get()),
  });
  /** Waits here until the person has agreed to spend without a limit. */
  const [asking, setAsking] = useState<Choice | null>(null);
  const save = useMutation({
    mutationFn: ({ choice, yes }: { choice: Choice; yes?: boolean }) =>
      read(api["usage-limits"].$put({ json: { choice, spendsRealMoney: yes } })),
    onSuccess: (saved) => {
      client.setQueryData(["usage-limits"], saved);
      setAsking(null);
    },
  });
  return (
    <Loaded query={query} what="usage limits">
      {({ choice, levels, hasPrograms }) => {
        const { program, money } = choice;
        const change = (next: Choice) => {
          const isFree = (c: Choice) => {
            const now = c.money.level === "own" ? c.money.own : levels.money[c.money.level];
            return now.perMessage === null && now.perMonth === null;
          };
          if (isFree(next) && !isFree(choice)) setAsking(next);
          else save.mutate({ choice: next });
        };
        return (
          <>
            {hasPrograms && (
              <Section
                title="Claude Code and Codex"
                intro="They run on your own plan, so nothing here costs extra. Unlimited never stops them."
              >
                <Segmented
                  size="md"
                  label="Limits for Claude Code and Codex"
                  value={program.level}
                  onChange={(level) => change({ ...choice, program: { ...program, level } })}
                  options={LEVELS}
                  className="max-w-110 *:flex-auto"
                />
                {program.level === "own" ? (
                  <OwnNumbers
                    fields={COUNTS}
                    now={program.own}
                    readText={readCount}
                    problem="Write a whole number, such as 40, or leave it empty for no limit."
                    onSave={(own) => change({ ...choice, program: { ...program, own } })}
                    busy={save.isPending}
                  />
                ) : (
                  <Numbers
                    fields={COUNTS}
                    now={levels.program[program.level]}
                    inWords={countWords}
                  />
                )}
                <PlanLeft
                  key={program.stopAtPlanLeft}
                  now={program.stopAtPlanLeft}
                  onSave={(stopAtPlanLeft) =>
                    change({ ...choice, program: { ...program, stopAtPlanLeft } })
                  }
                  busy={save.isPending}
                />
              </Section>
            )}
            <Section
              title="Paid services and API keys"
              intro="This is real money. A price that you agree to in the chat counts instead of the limit for one message. API keys and this server's own keys keep limits of their own."
            >
              <Segmented
                size="md"
                label="Limits for paid services and API keys"
                value={money.level}
                onChange={(level) => change({ ...choice, money: { ...money, level } })}
                options={LEVELS}
                className="max-w-110 *:flex-auto"
              />
              {money.level === "own" ? (
                <OwnNumbers
                  fields={AMOUNTS}
                  now={money.own}
                  readText={readDollars}
                  problem="Write an amount, such as 2.50, or leave it empty for no limit."
                  onSave={(own) => change({ ...choice, money: { ...money, own } })}
                  busy={save.isPending}
                />
              ) : (
                <Numbers fields={AMOUNTS} now={levels.money[money.level]} inWords={moneyWords} />
              )}
            </Section>
            <Problem error={save.error} />
            <Dialog
              open={!!asking}
              onClose={() => setAsking(null)}
              title="Spend without a limit?"
              description="This spends real money. One message can then cost any amount on your own keys, and nothing stops it but you."
              width={440}
              footer={
                <>
                  <Button onClick={() => setAsking(null)}>Keep a limit</Button>
                  <Button
                    look="primary"
                    busy={save.isPending}
                    onClick={() => asking && save.mutate({ choice: asking, yes: true })}
                  >
                    Spend without a limit
                  </Button>
                </>
              }
            />
          </>
        );
      }}
    </Loaded>
  );
}

type Fields<K extends string> = readonly { key: K; label: string }[];

function Numbers<K extends string>(props: {
  fields: Fields<K>;
  now: Record<K, number | null>;
  inWords(most: number | null): string;
}) {
  return (
    <dl className="grid max-w-110 gap-1 text-text-2">
      {props.fields.map(({ key, label }) => (
        <div key={key} className="flex justify-between gap-4">
          <dt>{label}</dt>
          <dd className="tabular-nums">{props.inWords(props.now[key])}</dd>
        </div>
      ))}
    </dl>
  );
}

function OwnNumbers<K extends string>(props: {
  fields: Fields<K>;
  now: Record<K, number | null>;
  /** undefined when it is not a number that fits. */
  readText(text: string): number | null | undefined;
  problem: string;
  onSave(now: Record<K, number | null>): void;
  busy: boolean;
}) {
  const { fields, now, readText, problem, onSave, busy } = props;
  const [typed, setTyped] = useState(
    () =>
      Object.fromEntries(fields.map(({ key }) => [key, now[key] ?? ""].map(String))) as Record<
        K,
        string
      >,
  );
  const [tried, setTried] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const read = fields.map(({ key }) => [key, readText(typed[key])] as const);
    if (read.some(([, value]) => value === undefined)) return;
    onSave(Object.fromEntries(read) as Record<K, number | null>);
  };
  return (
    <form onSubmit={submit} noValidate className="grid max-w-80 gap-4">
      {fields.map(({ key, label }) => (
        <Field
          key={key}
          label={label}
          error={tried && readText(typed[key]) === undefined ? problem : null}
        >
          <Input
            size="lg"
            inputMode="decimal"
            placeholder="No limit"
            value={typed[key]}
            onChange={(event) => setTyped({ ...typed, [key]: event.target.value })}
          />
        </Field>
      ))}
      <Button type="submit" busy={busy} className="justify-self-start">
        Save
      </Button>
    </form>
  );
}

function PlanLeft(props: { now: number | null; onSave(left: number | null): void; busy: boolean }) {
  const [typed, setTyped] = useState(String(props.now ?? ""));
  const left = readCount(typed);
  const isWrong = left === undefined || (left ?? 0) > 90;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!isWrong) props.onSave(left);
  };
  return (
    <form onSubmit={submit} noValidate className="grid max-w-80 gap-3">
      <Field
        label="Stop when this much of my plan is left"
        hint="In percent. Empty: it goes on until the plan is used up. Codex does not say how much is left."
        error={isWrong ? "Write a number from 1 to 90, or leave it empty." : null}
      >
        <Input
          size="lg"
          inputMode="numeric"
          placeholder="Never"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </Field>
      <Button type="submit" busy={props.busy} className="justify-self-start">
        Save
      </Button>
    </form>
  );
}
