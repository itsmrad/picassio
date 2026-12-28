import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Route, Switch } from "wouter";
import { App } from "./app.tsx";
import "./lib/theme.ts";
import { ConfirmEmailPage, ForgotPasswordPage, NewPasswordPage } from "./pages/account-email.tsx";
import "./styles.css";
import { keepFocus } from "./ui/keep-focus.ts";
import { pressOnce } from "./ui/press-once.ts";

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
