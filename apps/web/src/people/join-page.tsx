import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { api, auth, read } from "../lib/api.ts";
import { signOut } from "../pages/sign-out.ts";
import { Problem } from "../settings/parts.tsx";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Spinner } from "../ui/spinner.tsx";
import { usePageTitle } from "../ui/use-page-title.ts";

/** Where the link of an invitation leads. Nobody joins without pressing the button. */
export function JoinPage() {
  usePageTitle("Invitation");
  const [, go] = useLocation();
  const queries = useQueryClient();
  const [token] = useState(() => window.location.hash.slice(1));
  const me = auth.useSession().data?.user.email;
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => read(api.invites.look.$post({ json: { token } })),
    retry: false,
  });
  const isShown = !!invite.data;
  useEffect(() => {
    if (isShown) focusHeading();
  }, [isShown]);
  const accept = useMutation({
    mutationFn: () => read(api.invites.accept.$post({ json: { token } })),
    onSuccess: ({ projectId }) => {
      void queries.invalidateQueries({ queryKey: ["projects"] });
      go(`/project/${projectId}`, { replace: true });
    },
  });
  const toProjects = <Button onClick={() => go("/")}>All projects</Button>;

  if (invite.error) {
    return (
      <EmptyState
        className="h-full bg-bg-1"
        title="This invitation did not open"
        hint={invite.error.message}
        action={toProjects}
      />
    );
  }
  if (!invite.data) {
    return (
      <div
        role="status"
        aria-label="Opening the invitation"
        className="grid h-full place-items-center bg-bg-1"
      >
        <Spinner className="animate-spin text-text-3" />
      </div>
    );
  }
  const { projectName, ownerName, email, role, isForYou } = invite.data;
  return (
    <main className="grid h-full place-items-center overflow-y-auto bg-bg-1 p-4">
      <div className="grid w-full max-w-80 gap-4 wrap-anywhere">
        <h1 tabIndex={-1} className="font-semibold text-xl">
          {ownerName} invited you to "{projectName}"
        </h1>
        {isForYou ? (
          <>
            <p className="text-text-2">
              {role === "editor"
                ? "You can edit this project. What you generate or export uses your own keys and limits."
                : "You can view this project."}{" "}
              Everyone in it sees your name and email address.
            </p>
            <Problem error={accept.error} />
            <Button
              look="primary"
              size="lg"
              busy={accept.isPending}
              onClick={() => accept.mutate()}
            >
              Join the project
            </Button>
          </>
        ) : (
          <>
            <p className="text-text-2">
              This invitation is for {email}. You are signed in as {me}. Sign out, then sign in with
              that address.
            </p>
            <Button look="primary" size="lg" onClick={() => void signOut()}>
              Sign out
            </Button>
          </>
        )}
        {toProjects}
      </div>
    </main>
  );
}
