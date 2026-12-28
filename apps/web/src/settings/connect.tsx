import { useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useState } from "react";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { CopyText } from "../ui/copy-text.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { useCreateKey } from "./api-keys.tsx";
import { Loaded, Problem, Rows, Section } from "./parts.tsx";

type Program = InferResponseType<typeof api.connections.$get, 200>["programs"][number];

export function Connect() {
  const programs = useQuery({
    queryKey: ["connections"],
    queryFn: () => read(api.connections.$get()),
  });
  return (
    <Section
      title="Claude Code and Codex"
      intro="Edit your projects from an assistant in your terminal. Each program gets its own key."
    >
      <Loaded query={programs} what="programs">
        {({ programs }) => (
          <Rows label="Programs">
            {programs.map((program) => (
              <ProgramRow key={program.id} program={program} />
            ))}
          </Rows>
        )}
      </Loaded>
    </Section>
  );
}

function ProgramRow({ program: { name, command, after } }: { program: Program }) {
  const [open, setOpen] = useState(false);
  const create = useCreateKey();
  const key = create.data?.key;
  const start = () => {
    setOpen(true);
    create.mutate({ name, scopes: ["read", "edit"] });
  };
  const close = () => {
    setOpen(false);
    create.reset();
  };
  return (
    <li className="flex items-center gap-4 py-3">
      <p className="flex-1 font-medium">{name}</p>
      <Button onClick={start} aria-label={`Connect ${name}`}>
        Connect
      </Button>
      <Dialog
        open={open}
        onClose={key ? undefined : close}
        title={`Connect ${name}`}
        description="Paste this in a terminal. It holds a new key, and you cannot see it again."
        width={560}
        footer={
          key ? (
            <Button look="primary" onClick={close}>
              Done
            </Button>
          ) : (
            create.error && <Button onClick={start}>Try again</Button>
          )
        }
      >
        {key && (
          <div className="grid gap-3">
            <CopyText label="command" text={command.replaceAll("YOUR_KEY", key)} />
            <p>{after}</p>
            <p className="text-sm text-text-2">
              The key can see and change your projects. It cannot spend money. Revoke it under API
              keys.
            </p>
          </div>
        )}
        <p role="status" className={key && "sr-only"}>
          {create.isPending ? "Making a key" : key && "The command is ready to copy."}
        </p>
        <Problem error={create.error} />
      </Dialog>
    </li>
  );
}
