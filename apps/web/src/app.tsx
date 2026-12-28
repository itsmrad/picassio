import { QueryClientProvider } from "@tanstack/react-query";
import { type ComponentType, lazy, Suspense, useEffect, useRef, useState } from "react";
import { Redirect, Route, Switch, useRoute } from "wouter";
import { useUnsaved } from "./editor/unsaved.ts";
import { HelpDialog } from "./help/help-dialog.tsx";
import { auth } from "./lib/api.ts";
import { createQueries } from "./lib/queries.ts";
import { Page } from "./pages/page.tsx";
import { SignInAgain, SignInPage } from "./pages/sign-in.tsx";
import { Boundary } from "./ui/boundary.tsx";
import { Button } from "./ui/button.tsx";
import { CommandMenu } from "./ui/command-menu.tsx";
import { EmptyState } from "./ui/empty-state.tsx";
import { Loading } from "./ui/loading.tsx";
import { loadEarly, part } from "./ui/part.tsx";
import { Shortcuts } from "./ui/shortcut-list.tsx";
import { Toasts } from "./ui/toast.tsx";
import { TooltipProvider } from "./ui/tooltip.tsx";

const loadEditor = () => import("./pages/editor.tsx");
const EditorPage = lazy(loadEditor);
const frame = (
  <Page>
    <Loading />
  </Page>
);
const ProjectsPage = part(async () => (await import("./pages/projects.tsx")).ProjectsPage, frame);
// Beside the session, which it waits for anyway.
if (location.pathname === "/") loadEarly(ProjectsPage);
/** A page that shows its frame at once, while its code is on its way. */
function framed<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  const Content = lazy(load) as unknown as ComponentType<P>;
  return (props: P) => (
    <Suspense fallback={frame}>
      <Content {...props} />
    </Suspense>
  );
}
const BinPage = framed(async () => ({ default: (await import("./pages/bin.tsx")).BinPage }));
const SeriesPage = framed(async () => ({
  default: (await import("./series/series-page.tsx")).SeriesPage,
}));
const SettingsPage = framed(async () => ({
  default: (await import("./pages/settings.tsx")).SettingsPage,
}));
const JoinPage = framed(async () => ({
  default: (await import("./people/join-page.tsx")).JoinPage,
}));
const StylesPage = framed(async () => ({
  default: (await import("./styles-ui/styles-page.tsx")).StylesPage,
}));
const StylePage = framed(async () => ({
  default: (await import("./styles-ui/style-page.tsx")).StylePage,
}));
const RecreateStartPage = framed(async () => ({
  default: (await import("./recreate/start-page.tsx")).RecreateStartPage,
}));
const RecreatePage = framed(async () => ({
  default: (await import("./recreate/recreate-page.tsx")).RecreatePage,
}));
const SharedStylePage = lazy(async () => ({
  default: (await import("./styles-ui/shared-style-page.tsx")).SharedStylePage,
}));
const ClipsPage = framed(async () => ({
  default: (await import("./clips/clips-page.tsx")).ClipsPage,
}));
const RunPage = framed(async () => ({
  default: (await import("./clips/run-page.tsx")).RunPage,
}));
// Without its messages the app still works, so a failed download must not take the page away.
const ApplyNews = lazy(() =>
  import("./styles-ui/apply-news.tsx").then(
    (m) => ({ default: m.ApplyNews }),
    () => ({ default: () => [] }),
  ),
);

export function App() {
  const [queries] = useState(createQueries);
  return (
    <TooltipProvider>
      <Boundary>
        <Suspense>
          <QueryClientProvider client={queries}>
            <Pages />
          </QueryClientProvider>
        </Suspense>
      </Boundary>
      <CommandMenu />
      <Shortcuts />
      <HelpDialog />
      <Toasts />
    </TooltipProvider>
  );
}

/** Whoever signed in here first. All that this page holds in memory is theirs. */
let owner: string | undefined;

function Pages() {
  const session = useSession();
  const [, shared] = useRoute("/shared-style/:id");
  const unsaved = useUnsaved((s) => s.unsaved);
  const user = useRef<{ id: string; email: string } | null>(null);
  if (!session) return null;
  const now = session.data?.user;
  // Unsaved edits live in the open editor, so it stays until their owner has signed in again.
  if (!unsaved || !user.current) user.current = now ?? null;

  // Opens without an account too.
  if (shared)
    return <SharedStyle key={`${shared.id} ${now?.id}`} id={shared.id} signedIn={!!now} />;
  if (user.current) {
    owner ??= user.current.id;
    if (user.current.id !== owner) return <StartAgain />;
    return (
      <>
        <SignedIn key={user.current.id} />
        {now?.id !== user.current.id && <SignInAgain email={user.current.email} />}
      </>
    );
  }
  if (!session.error) return <SignInPage />;
  return (
    <EmptyState
      className="h-full bg-bg-1"
      title="Can't reach the server"
      hint="Check your connection, then try again."
      action={<Button onClick={() => session.refetch()}>Try again</Button>}
    />
  );
}

/** Forgets the person before: what they copied, their messages, and all else kept in memory. */
function StartAgain() {
  const [stayed, setStayed] = useState(false);
  useEffect(() => {
    location.reload();
    // The browser may ask first, and the person may choose to stay.
    const timer = setTimeout(() => setStayed(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  if (!stayed) return null;
  return (
    <EmptyState
      className="h-full bg-bg-1"
      title="Someone else was signed in here"
      hint="Reload the page to see your projects."
      action={<Button onClick={() => location.reload()}>Reload</Button>}
    />
  );
}

/** The session as last known. Asking again must not blank the page or a half-typed form. */
function useSession() {
  const session = auth.useSession();
  const known = useRef<typeof session | null>(null);
  if (!session.isPending) known.current = session;
  return known.current;
}

/** What it reads is for one person only, as in `SignedIn`. */
function SharedStyle(props: { id: string; signedIn: boolean }) {
  const [queries] = useState(createQueries);
  return (
    <QueryClientProvider client={queries}>
      <SharedStylePage {...props} />
    </QueryClientProvider>
  );
}

function SignedIn() {
  const [queries] = useState(createQueries);
  // So that a project opens at once from the start page, and the start page from a project.
  useEffect(() => {
    loadEditor().catch(() => {});
    loadEarly(ProjectsPage);
  }, []);
  return (
    <QueryClientProvider client={queries}>
      <Switch>
        <Route path="/" component={ProjectsPage} />
        <Route path="/bin" component={BinPage} />
        <Route path="/settings/:section?">
          {({ section }) => <SettingsPage section={section} />}
        </Route>
        <Route path="/project/:id">{({ id }) => <EditorPage key={id} projectId={id} />}</Route>
        <Route path="/project/:id/series">
          {({ id }) => <SeriesPage key={id} projectId={id} />}
        </Route>
        <Route path="/recreate" component={RecreateStartPage} />
        <Route path="/recreate/:id/:step?">
          {({ id, step }) => <RecreatePage key={id} id={id} step={step} />}
        </Route>
        <Route path="/clips" component={ClipsPage} />
        <Route path="/clips/:id">{({ id }) => <RunPage key={id} id={id} />}</Route>
        <Route path="/join" component={JoinPage} />
        <Route path="/styles" component={StylesPage} />
        <Route path="/styles/:id">{({ id }) => <StylePage id={id} />}</Route>
        <Route>
          <Redirect to="/" replace />
        </Route>
      </Switch>
      <Suspense>
        <ApplyNews />
      </Suspense>
    </QueryClientProvider>
  );
}
