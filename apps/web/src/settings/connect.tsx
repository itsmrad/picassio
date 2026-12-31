import { useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { type FormEvent, useState } from "react";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { useCreateKey } from "./api-keys.tsx";
import { CopyText, Loaded, Problem, Rows, Section } from "./parts.tsx";
import { readDollars } from "./words.ts";

type Program = InferResponseType<typeof api.connections.$get, 200>["programs"][number];

export function Connect() {
  const programs = useQuery({
    queryKey: ["connections"],
    queryFn: () => read(api.connections.$get()),
  });
  return (
    <Section
      title="Claude Code and Codex"
      intro="Make and edit videos from an assistant in your terminal, with the tools on your computer. Each program gets its own key."
    >
      <Loaded query={programs} what="programs">
        {({ programs, firstSentence }) => (
          <Rows label="Programs">
            {programs.map((program) => (
              <ProgramRow key={program.id} program={program} firstSentence={firstSentence} />
            ))}
          </Rows>
        )}
      </Loaded>
    </Section>
  );
}

function ProgramRow({ program, firstSentence }: { program: Program; firstSentence: string }) {
  const { name, command, start } = program;
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState("0");
  const [tried, setTried] = useState(false);
  const create = useCreateKey();
  const key = create.data?.key;
  const close = () => {
    setOpen(false);
    setLimit("0");
    setTried(false);
    create.reset();
  };
  const monthlyLimitUsd = readDollars(limit) ?? undefined;
  const makeKey = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (monthlyLimitUsd === undefined) return;
    create.mutate({ name, scopes: ["read", "edit", "generate", "export"], monthlyLimitUsd });
  };
  return (
    <li className="flex items-center gap-4 py-3">
      <p className="flex-1 font-medium">{name}</p>
      <Button onClick={() => setOpen(true)} aria-label={`Connect ${name}`}>
        Connect
      </Button>
      <Dialog
        open={open}
        onClose={key ? undefined : close}
        title={`Connect ${name}`}
        description={
          key
            ? "The line holds a new key, and you cannot see it again."
            : `${name} can then see, change, and export your projects, and add files it makes on your computer.`
        }
        width={560}
        footer={
          key && (
            <Button look="primary" onClick={close}>
              Done
            </Button>
          )
        }
      >
        {key ? (
          <>
            <ol className="grid list-decimal gap-4 pl-5">
              <li>
                <p className="mb-1.5">Paste this in a terminal.</p>
                <CopyText label="command" text={command.replaceAll("YOUR_KEY", key)} />
              </li>
              <li>{start}</li>
              <li>
                <p className="mb-1.5">Type what you want, for example:</p>
                <CopyText label="first sentence" text={firstSentence} prose />
              </li>
            </ol>
            <p className="mt-4 text-sm text-text-2">
              To disconnect it, revoke its key under API keys.
            </p>
          </>
        ) : (
          <form onSubmit={makeKey} noValidate className="grid gap-4">
            <Field
              label="Most it may spend in a month, in dollars"
              hint="With 0 it uses only what is free. Above 0, it is told to ask you before each price."
              error={
                tried && monthlyLimitUsd === undefined
                  ? "Write an amount up to 100000, such as 0 or 10."
                  : null
              }
            >
              <Input
                autoFocus
                inputMode="decimal"
                className="max-w-32"
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
              />
            </Field>
            <Problem error={create.error} />
            <Button
              type="submit"
              look="primary"
              busy={create.isPending}
              className="justify-self-end"
            >
              Show the steps
            </Button>
          </form>
        )}
        <p role="status" className="sr-only">
          {create.isPending ? "Making a key" : key && "The line is ready to copy."}
        </p>
      </Dialog>
    </li>
  );
}
