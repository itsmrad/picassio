import { type ComponentType, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Route, Switch } from "wouter";
import { App } from "./app.tsx";
import "./lib/theme.ts";
import "./styles.css";
import { keepFocus } from "./ui/keep-focus.ts";
import { part } from "./ui/part.tsx";
import { pressOnce } from "./ui/press-once.ts";

/** Where the links in our emails lead. */
type EmailPages = typeof import("./pages/account-email.tsx");
const emailPage = (pick: (pages: EmailPages) => ComponentType) =>
  part(async () => pick(await import("./pages/account-email.tsx")), null);
const ForgotPasswordPage = emailPage((pages) => pages.ForgotPasswordPage);
const NewPasswordPage = emailPage((pages) => pages.NewPasswordPage);
const ConfirmEmailPage = emailPage((pages) => pages.ConfirmEmailPage);

keepFocus();
pressOnce();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Switch>
      <Route path="/forgot-password" component={ForgotPasswordPage} />
      <Route path="/new-password" component={NewPasswordPage} />
      <Route path="/confirm-email" component={ConfirmEmailPage} />
      <Route component={App} />
    </Switch>
  </StrictMode>,
);
