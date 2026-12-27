import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { useCreateKey } from "./api-keys.tsx";
import { CopyText, Loaded, Problem, Rows, Section } from "./parts.tsx";

interface Program {
  id: string;
  name: string;
  /** To paste in a terminal, with YOUR_KEY where the key goes. */
  command: string;
  /** What to do next, in a sentence. */
  after: string;
}

/** Null when this server cannot be used by other programs. */
const getPrograms = async () => {
  try {
    // shortcut: not the typed client, use it once the route is on this branch.
    const found = await read<{ programs: Program[] }>(fetch("/api/connections"));
    return found.programs;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
};

export function Connect() {
  const programs = useQuery({ queryKey: ["connections"], queryFn: getPrograms });
  return (
    <Section
      title="Claude Code and Codex"
      intro="Edit your projects from an assistant in your terminal. Each program gets its own key."
    >
      <Loaded query={programs} what="programs">
        {(list) =>
          list ? (
            <Rows label="Programs">
              {list.map((program) => (
                <ProgramRow key={program.id} program={program} />
              ))}
            </Rows>
          ) : (
            <p className="text-text-2">This server does not offer it yet.</p>
          )
        }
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
      <Button size="sm" onClick={start} aria-label={`Connect ${name}`}>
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
        {create.isPending && <p role="status">Making a key</p>}
        <Problem error={create.error} />
      </Dialog>
    </li>
  );
}
