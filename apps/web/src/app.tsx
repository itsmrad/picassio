import { lazy, Suspense } from "react";
import { Redirect, Route, Switch } from "wouter";
import { auth } from "./lib/api.ts";
import { BinPage } from "./pages/bin.tsx";
import { ProjectsPage } from "./pages/projects.tsx";
import { SettingsPage } from "./pages/settings.tsx";
import { SignInPage } from "./pages/sign-in.tsx";
import { Boundary } from "./ui/boundary.tsx";
import { Button } from "./ui/button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";
import { Shortcuts } from "./ui/shortcut-list.tsx";
import { Toasts } from "./ui/toast.tsx";
import { TooltipProvider } from "./ui/tooltip.tsx";

const EditorPage = lazy(() => import("./pages/editor.tsx"));

export function App() {
  return (
    <TooltipProvider>
      <Boundary>
        <Suspense>
          <Pages />
        </Suspense>
      </Boundary>
      <Shortcuts />
      <Toasts />
    </TooltipProvider>
  );
}

function Pages() {
  const session = auth.useSession();
  if (session.isPending) return null;
  if (session.error) {
    return (
      <EmptyState
        className="h-full"
        title="Can't reach the server"
        hint="Check your connection, then try again."
        action={<Button onClick={() => session.refetch()}>Try again</Button>}
      />
    );
  }
  if (!session.data) return <SignInPage />;
  return (
    <Switch>
      <Route path="/" component={ProjectsPage} />
      <Route path="/bin" component={BinPage} />
      <Route path="/settings/:section?">
        {({ section }) => <SettingsPage section={section} />}
      </Route>
      <Route path="/project/:id">{({ id }) => <EditorPage key={id} projectId={id} />}</Route>
      <Route>
        <Redirect to="/" replace />
      </Route>
    </Switch>
  );
}
