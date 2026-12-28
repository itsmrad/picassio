import { UNTITLED } from "@picassio/core/ids";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { drafts } from "../chat/drafts.ts";
import { takeSentence } from "../landing/kept-sentence.ts";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Loading } from "../ui/loading.tsx";
import { Page } from "./page.tsx";

/** Several tabs can be signed in at the same moment. The one in front gets the new project. */
const inFront = () =>
  new Promise<void>((resolve) => {
    const look = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", look);
      resolve();
    };
    document.addEventListener("visibilitychange", look);
    look();
  });

/**
 * Makes a project from the sentence of the landing page, and opens it with the sentence in the message
 * field. The person sends it: that can cost money, and somebody new has nothing linked yet.
 */
export function StartFromSentence({ email, onNone }: { email: string; onNone(): void }) {
  const [, go] = useLocation();
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setError(null);
    await inFront();
    try {
      const found = await takeSentence(email, async (text) => {
        const canvas = { width: 1080, height: 1920 };
        const project = await read(api.projects.$post({ json: { name: UNTITLED, canvas } }));
        drafts.writeFirst(project.id, text);
        // Someone who went elsewhere meanwhile finds it in the list.
        if (location.pathname === "/") go(`/project/${project.id}`);
      });
      if (!found) onNone();
    } catch (problem) {
      setError((problem as Error).message);
    }
  };
  useEffect(() => {
    void start();
  }, []);

  return (
    <Page>
      <h1 className="sr-only">New project</h1>
      {error === null ? (
        <Loading what="your new project" />
      ) : (
        <EmptyState
          isError
          className="py-24"
          title="Your project did not start"
          hint={`${error} What you wrote is kept.`}
          action={
            <>
              <Button look="primary" onClick={start}>
                Try again
              </Button>
              <Button onClick={onNone}>All projects</Button>
            </>
          }
        />
      )}
    </Page>
  );
}
