import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { api, auth, read } from "../lib/api.ts";
import { readAgain } from "../lib/queries.ts";
import { Confirm, Loaded, Problem, Rows } from "../settings/parts.tsx";
import { Button } from "../ui/button.tsx";
import { CopyText } from "../ui/copy-text.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Select } from "../ui/select.tsx";
import { toast } from "../ui/toast.tsx";
import { ROLES } from "./roles.ts";

const project = api.projects[":id"];
type People = InferResponseType<typeof project.people.$get>;
type Person = People["people"][number];
type Invite = People["invites"][number];
type InvitedRole = (typeof ROLES)[number]["value"];

interface Props {
  project: { id: string; name: string };
  onClose(): void;
  /** The person took themselves out of the project. */
  onLeft(): void;
}

/** Who works on a project. The owner lets people in here, and others can leave. */
export function PeopleDialog({ project: { id, name }, onClose, onLeft }: Props) {
  const people = useQuery({
    queryKey: ["people", id],
    queryFn: () => read(project.people.$get({ param: { id } })),
    staleTime: 0,
  });
  const me = auth.useSession().data?.user.id;
  const isOwner = people.data?.role === "owner";
  return (
    <Dialog open onClose={onClose} title={`People in "${name}"`}>
      <div className="grid grid-cols-1 gap-5">
        {isOwner && <InviteForm projectId={id} invites={people.data?.invites ?? []} />}
        <Loaded query={people} what="list of people">
          {(data) => (
            <>
              <Rows label="People">
                {data.people.map((person) => (
                  <PersonRow
                    key={person.userId}
                    {...{ projectId: id, person, isOwner }}
                    isMe={person.userId === me}
                    onLeft={onLeft}
                  />
                ))}
              </Rows>
              {data.invites.length > 0 && (
                <section className="grid gap-2">
                  <h3 className="font-medium">Invited, not here yet</h3>
                  <Rows label="Invitations">
                    {data.invites.map((invite) => (
                      <InviteRow key={invite.id} projectId={id} invite={invite} />
                    ))}
                  </Rows>
                </section>
              )}
            </>
          )}
        </Loaded>
      </div>
    </Dialog>
  );
}

function InviteForm({ projectId, invites }: { projectId: string; invites: Invite[] }) {
  const queries = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitedRole>("editor");
  const [error, setError] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: (json: { email: string; role: InvitedRole }) =>
      read(project.invites.$post({ param: { id: projectId }, json })),
    onSuccess: () => {
      setEmail("");
      return readAgain(queries, ["people", projectId]);
    },
    onError: ({ message }) => setError(message),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter their email address.");
    setError(null);
    invite.mutate({ email, role });
  };
  // Gone from the list means used or cancelled, and then its link is dead.
  const sent = invites.some(({ id }) => id === invite.data?.id) ? invite.data : null;
  return (
    <form onSubmit={submit} noValidate className="grid gap-3">
      <Field label="Invite by email" error={error}>
        <Input
          type="email"
          autoFocus
          autoComplete="off"
          placeholder="name@example.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <div className="flex gap-2">
        <Select
          label="What they can do"
          value={role}
          onChange={setRole}
          options={ROLES}
          className="flex-1"
        />
        <Button type="submit" look="primary" busy={invite.isPending}>
          Invite
        </Button>
      </div>
      <div role="status" className="grid gap-2 empty:hidden">
        {sent && (
          <p className="text-text-2 wrap-anywhere">
            {sent.link
              ? `This server cannot send email. Send this link to ${sent.email} yourself. It works once, for 7 days.`
              : `We sent a link to ${sent.email}. It works once, for 7 days.`}
          </p>
        )}
        {sent?.link && <CopyText text={sent.link} label="invitation link" />}
      </div>
    </form>
  );
}

interface PersonProps {
  projectId: string;
  person: Person;
  isOwner: boolean;
  isMe: boolean;
  onLeft(): void;
}
function PersonRow({ projectId, person, isOwner, isMe, onLeft }: PersonProps) {
  const { userId, name, email, role } = person;
  const queries = useQueryClient();
  const [asking, setAsking] = useState(false);
  const param = { id: projectId, userId };
  const one = project.people[":userId"];
  const change = useMutation({
    mutationFn: (json: { role: InvitedRole }) => read(one.$patch({ param, json })),
    onError: ({ message }) => toast(message, { kind: "error" }),
    onSettled: () => readAgain(queries, ["people", projectId]),
  });
  const remove = useMutation({
    mutationFn: () => read(one.$delete({ param })),
    onSuccess: async () => {
      if (isMe) return;
      setAsking(false);
      await readAgain(queries, ["people", projectId]);
    },
  });
  return (
    <li className="flex min-h-12 items-center gap-2 py-2">
      <Who name={isMe ? `${name} (you)` : name} email={email} />
      {role === "owner" ? (
        <span className="text-text-2">Owner</span>
      ) : isOwner ? (
        <Select
          label={`What ${name} can do`}
          value={change.isPending ? change.variables.role : role}
          onChange={(next) => change.mutate({ role: next })}
          options={ROLES}
        />
      ) : (
        <span className="text-text-2">{ROLES.find(({ value }) => value === role)!.label}</span>
      )}
      {isMe && role !== "owner" && <Button onClick={() => setAsking(true)}>Leave</Button>}
      {isOwner && role !== "owner" && (
        <IconButton label={`Remove ${name}`} onClick={() => setAsking(true)}>
          <X />
        </IconButton>
      )}
      <Confirm
        open={asking}
        title={isMe ? "Leave this project?" : `Remove ${name}?`}
        text={
          isMe
            ? "You need a new invitation to come back. Your work in progress stops. What you added stays in the project."
            : "They can't open the project any more, and their work in progress stops. What they added stays in the project."
        }
        action={isMe ? "Leave" : "Remove"}
        busy={remove.isPending}
        error={remove.error}
        // Not when the page has changed meanwhile.
        onConfirm={() => remove.mutate(undefined, { onSuccess: () => isMe && onLeft() })}
        onClose={() => {
          setAsking(false);
          remove.reset();
        }}
      />
    </li>
  );
}

function InviteRow({ projectId, invite }: { projectId: string; invite: Invite }) {
  const { id: inviteId, email, role } = invite;
  const queries = useQueryClient();
  const cancel = useMutation({
    mutationFn: () =>
      read(project.invites[":inviteId"].$delete({ param: { id: projectId, inviteId } })),
    // Also after an error: the person may have joined just before.
    onSettled: () => readAgain(queries, ["people", projectId]),
  });
  return (
    <li className="grid gap-1 py-2">
      <div className="flex min-h-8 items-center gap-2">
        <p className="min-w-0 flex-1 truncate" title={email}>
          {email}
        </p>
        <span className="text-text-2">{ROLES.find(({ value }) => value === role)!.label}</span>
        <Button
          size="sm"
          busy={cancel.isPending}
          aria-label={`Cancel the invitation for ${email}`}
          onClick={() => cancel.mutate()}
        >
          Cancel
        </Button>
      </div>
      <Problem error={cancel.error} />
    </li>
  );
}

const Who = ({ name, email }: { name: string; email: string }) => (
  <div className="min-w-0 flex-1">
    <p className="truncate font-medium">{name}</p>
    <p className="truncate text-sm text-text-2" title={email}>
      {email}
    </p>
  </div>
);
