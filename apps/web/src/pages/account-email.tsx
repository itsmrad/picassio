import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { auth } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Field } from "../ui/field.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Input } from "../ui/input.tsx";
import { usePageTitle } from "../ui/use-page-title.ts";
import { explain } from "./explain-sign-in.ts";

/** Where the links in our emails lead. They open signed in or not, so they stand outside the app. */
export function ForgotPasswordPage() {
  return (
    <Page title="Forgot password?">
      <AskForLink
        hint="We send you a link to choose a new one."
        ask={(email) => auth.requestPasswordReset({ email })}
      />
      <ToApp>Back to sign in</ToApp>
    </Page>
  );
}

export function NewPasswordPage() {
  const token = new URLSearchParams(window.location.search).get("token");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"choose" | "expired" | "unsure" | "done">(
    token ? "choose" : "expired",
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < 10) return setError("Use at least 10 characters.");
    if (password.length > 128) return setError("Use at most 128 characters.");
    setBusy(true);
    setError(null);
    const refused = await refusal(auth.resetPassword({ newPassword: password, token: token! }));
    setBusy(false);
    if (!refused) setState("done");
    else if (refused.code === "INVALID_TOKEN") setState("expired");
    else if (refused.status >= 500) setState("unsure");
    else setError(explain(refused).text);
  };

  if (state === "done") {
    return (
      <Page title="Password changed">
        <p role="status" className="text-text-2">
          You are signed out everywhere. Your API keys stopped working too. Make new ones in
          Settings. Your webhooks are paused. If you had connected your own AI service, it was
          removed. Add it again in Settings. Work in progress that costs money was stopped.
        </p>
        <p className="text-text-2">
          Keys for other AI services are still saved. Someone else may have added one, so{" "}
          <a href="/settings/your-keys" className="font-medium underline underline-offset-3">
            check your keys
          </a>
          .
        </p>
        <p className="text-text-2">
          Links you shared still work. To end one, open its project and choose Export, or open the
          style and choose Share. Then choose Stop sharing.
        </p>
        <ToApp>Sign in</ToApp>
      </Page>
    );
  }
  if (state === "expired") {
    return (
      <Page title="This link has expired">
        <AskForLink
          hint="A link works once, for one hour. Get a new one."
          ask={(email) => auth.requestPasswordReset({ email })}
        />
        <ToApp>Back to sign in</ToApp>
      </Page>
    );
  }
  if (state === "unsure") {
    return (
      <Page title="Something went wrong">
        <p role="alert" className="text-text-2">
          Your password may already have changed. Try signing in, or get a new link.
        </p>
        <ToApp>Sign in</ToApp>
        <AskForLink
          hint="We send you a link to choose a new one."
          ask={(email) => auth.requestPasswordReset({ email })}
        />
      </Page>
    );
  }
  return (
    <Page title="Choose a new password">
      <form onSubmit={submit} noValidate className="grid gap-4">
        <Field label="New password" hint="At least 10 characters." error={error}>
          <Input
            size="lg"
            type="password"
            name="password"
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Button type="submit" look="primary" size="lg" busy={busy}>
          Change password
        </Button>
      </form>
    </Page>
  );
}

export function ConfirmEmailPage() {
  const user = auth.useSession().data?.user;
  const token = new URLSearchParams(window.location.search).get("token");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"ask" | "press" | "expired" | "done">(token ? "press" : "ask");

  const confirm = async () => {
    setBusy(true);
    setError(null);
    const refused = await refusal(
      auth.$fetch("/confirm-email", { method: "POST", body: { token } }),
    );
    setBusy(false);
    if (!refused) setState("done");
    else if (refused.status === 401) setState("expired");
    else setError(explain(refused).text);
  };

  if (state === "done" || (state === "ask" && user?.emailVerified)) {
    return (
      <Page title="Your email is confirmed">
        <ToApp>{user ? "Continue to Picassio" : "Sign in"}</ToApp>
      </Page>
    );
  }
  if (state === "press") {
    return (
      <Page title="Confirm your email">
        <p className="text-text-2">
          Only confirm if you made this Picassio account yourself. If not, close this page.
        </p>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <Button look="primary" size="lg" busy={busy} onClick={confirm}>
          Confirm email address
        </Button>
      </Page>
    );
  }
  return (
    <Page title={state === "expired" ? "This link has expired" : "Confirm your email"}>
      <AskForLink
        // Anew once we know who is signed in.
        key={user?.email}
        known={user?.email}
        hint={
          state === "expired"
            ? "A link works for one hour. Get a new one."
            : "Open the link in the email we sent you, or get a new one."
        }
        ask={(email) => auth.sendVerificationEmail({ email })}
      />
      <ToApp>Continue to Picassio</ToApp>
    </Page>
  );
}

interface Answer {
  error: { code?: string; status: number } | null;
}
/** Why the server refused, if it did. */
const refusal = (request: Promise<Answer>) =>
  request.then(
    ({ error }) => error,
    () => ({ code: undefined, status: 0 }),
  );

interface AskProps {
  hint: string;
  /** The address of whoever is signed in. */
  known?: string;
  ask: (email: string) => Promise<Answer>;
}
function AskForLink({ hint, known, ask }: AskProps) {
  const [email, setEmail] = useState(known ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [links, setLinks] = useState("email");
  useEffect(() => {
    // No answer means nothing yet: asking for the link says what is wrong.
    auth
      .$fetch<{ links: string }>("/mail")
      .then(({ data }) => setLinks(data?.links ?? "email"))
      .catch(() => {});
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter your email address.");
    setBusy(true);
    setError(null);
    const refused = await refusal(ask(email));
    setBusy(false);
    if (refused) setError(explain(refused).text);
    else setAsked(true);
  };

  if (links === "nowhere") {
    return (
      <p role="status" className="text-text-2">
        This server cannot send email. Ask the person who runs it for help.
      </p>
    );
  }
  if (asked && links === "log") {
    return (
      <p ref={takeFocus} tabIndex={-1} className="break-words text-text-2">
        This server cannot send email. If {email} has an account, the link is in the server's log.
      </p>
    );
  }
  if (asked) {
    return (
      <div className="grid gap-1">
        <h2 ref={takeFocus} tabIndex={-1} aria-describedby="on-its-way" className="font-semibold">
          Check your email
        </h2>
        <p id="on-its-way" className="break-words text-text-2">
          If {email} has an account, a link is on its way. Nothing after a few minutes? Look in your
          spam folder, and check the address.
        </p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <p className="text-text-2">
        {links === "log" ? "This server cannot send email. The link goes to its log." : hint}
      </p>
      <Field label="Email" error={error}>
        <Input
          size="lg"
          type="email"
          name="email"
          autoComplete="email"
          autoFocus={!known}
          readOnly={!!known}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <Button type="submit" look="primary" size="lg" busy={busy}>
        Send link
      </Button>
    </form>
  );
}

/** For what takes the place of the form, so that it is read out. */
const takeFocus = (element: HTMLElement | null) => element?.focus();

function Page({ title, children }: { title: string; children: ReactNode }) {
  usePageTitle(title);
  const [first] = useState(title);
  // What came of the press is in the title, and the button that was pressed is gone.
  useEffect(() => {
    if (title !== first) focusHeading();
  }, [title, first]);
  return (
    <main className="grid h-full place-items-center overflow-y-auto bg-bg-1 p-4">
      <div className="grid w-full max-w-80 gap-4">
        <h1 tabIndex={-1} className="font-semibold text-xl">
          {title}
        </h1>
        {children}
      </div>
    </main>
  );
}

/** Loads the app anew, because the session may have ended. Whoever is still signed in goes on to it. */
const ToApp = ({ children }: { children: string }) => (
  <a
    href="/sign-in"
    className="justify-self-start font-medium underline underline-offset-3 touch:py-3"
  >
    {children}
  </a>
);
