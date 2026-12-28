import { type ComponentType, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Route, Switch, useLocation } from "wouter";
import { Landing } from "./landing/landing.tsx";
import "./lib/theme.ts";
import { noteSignedIn, signedInHere } from "./lib/signed-in-here.ts";
import "./styles.css";
import { keepFocus } from "./ui/keep-focus.ts";
import { loadEarly, part } from "./ui/part.tsx";
import { pressOnce } from "./ui/press-once.ts";

const App = part(async () => (await import("./app.tsx")).App, null);

/** Where the links in our emails lead. */
type EmailPages = typeof import("./pages/account-email.tsx");
const emailPage = (pick: (pages: EmailPages) => ComponentType) =>
  part(async () => pick(await import("./pages/account-email.tsx")), null);
const ForgotPasswordPage = emailPage((pages) => pages.ForgotPasswordPage);
const NewPasswordPage = emailPage((pages) => pages.NewPasswordPage);
const ConfirmEmailPage = emailPage((pages) => pages.ConfirmEmailPage);

/**
 * A visitor gets the landing page without the app, which loads once they go on. The app shows it too,
 * when somebody has signed out.
 */
function Start() {
  const [path] = useLocation();
  const [inApp, setInApp] = useState(() => signedInHere());
  if (path !== "/" && !inApp) setInApp(true);
  useEffect(() => {
    if (inApp) return;
    const loadApp = () => loadEarly(App);
    const look = () => signedInHere() && setInApp(true);
    // Asked as index.html does, so that there is one request.
    fetch("/api/auth/get-session", { credentials: "include" })
      .then((answer) => answer.json())
      .then((session) => {
        if (!session?.user) return;
        noteSignedIn(true);
        look();
      })
      .catch(() => {});
    // Signed in in another tab.
    addEventListener("storage", look);
    const presses = ["pointerdown", "keydown"] as const;
    for (const press of presses) addEventListener(press, loadApp, { once: true });
    return () => {
      removeEventListener("storage", look);
      for (const press of presses) removeEventListener(press, loadApp);
    };
  }, [inApp]);
  return inApp ? <App /> : <Landing />;
}

keepFocus();
pressOnce();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Switch>
      <Route path="/forgot-password" component={ForgotPasswordPage} />
      <Route path="/new-password" component={NewPasswordPage} />
      <Route path="/confirm-email" component={ConfirmEmailPage} />
      <Route component={Start} />
    </Switch>
  </StrictMode>,
);
