import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useUnsaved } from "../editor/unsaved.ts";
import { keepSentenceFor } from "../landing/kept-sentence.ts";
import { api, auth, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { explain } from "./explain-sign-in.ts";

const MIN_PASSWORD = 10;
const MAX_PASSWORD = 128;

/** Starts at a fixed height, so that an error under a field does not move the form.
 * Shown at any address while signed out, so that signing in continues where the link led. */
export const SignInPage = () => (
  <main className="flex h-full items-start justify-center overflow-y-auto bg-bg-1 px-4 pt-[max(16px,28vh)] pb-4">
    <SignInForm />
  </main>
);

/** Over an editor whose owner was signed out while it held unsaved edits. */
export const SignInAgain = ({ email }: { email: string }) => (
  <Dialog
    open
    width={352}
    title="Sign in again"
    description="You were signed out. Your last changes are still here, and are saved once you sign in."
  >
    <SignInForm again={email} />
    <Button
      look="quiet"
      size="lg"
      className="mt-2 w-full"
      onClick={() => useUnsaved.setState({ unsaved: false })}
    >
      Discard changes and use another account
    </Button>
  </Dialog>
);

/** `again`: the email of the account that must come back. */
function SignInForm({ again }: { again?: string }) {
  const [asked] = useState(() => new URLSearchParams(window.location.search));
  const refused = asked.get("error") === "account_not_linked";
  // The landing page leads to /sign-in?new.
  const [isNew, setNew] = useState(!again && !refused && asked.has("new"));
  const [email, setEmail] = useState(again ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [mustConfirm, setMustConfirm] = useState(false);
  const [error, setError] = useState<{ field: "email" | "password"; text: string } | null>(
    // Signing in with Google comes back here when it was refused.
    refused ? explain({ code: "account_not_linked", status: 401 }) : null,
  );

  // The button that was pressed is off while it works, so the focus would be lost.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLElement>(`[name=${error.field}]`)?.focus();
  }, [error]);

  const setup = useQuery({ queryKey: ["setup"], queryFn: () => read(api.setup.$get()) });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return setError({ field: "email", text: "Enter your email address." });
    }
    if (isNew && password.length < MIN_PASSWORD) {
      return setError({ field: "password", text: `Use at least ${MIN_PASSWORD} characters.` });
    }
    if (password.length > MAX_PASSWORD) {
      return setError({ field: "password", text: `Use at most ${MAX_PASSWORD} characters.` });
    }
    setBusy(true);
    setError(null);
    try {
      const { data, error: refused } = isNew
        ? await auth.signUp.email({ email, password, name: email.split("@")[0]! })
        : await auth.signIn.email({ email, password });
      if (refused) setError(explain({ ...refused, confirmFirst: setup.data?.confirmFirst }));
      else if (!data.token) {
        keepSentenceFor(email);
        setMustConfirm(true);
      }
    } catch {
      setError(explain({ status: 0 }));
    }
    setBusy(false);
  };

  const withGoogle = async () => {
    const { data } = await auth.signIn.social({
      provider: "google",
      callbackURL: window.location.href,
      disableRedirect: !!again,
    });
    // In a tab of its own, because leaving this page would lose the edits.
    if (again && data?.url) window.open(data.url);
  };

  if (mustConfirm) {
    return (
      <div className="grid w-full max-w-80 gap-4">
        <h1 className="font-semibold text-xl">Check your email</h1>
        <p role="status" className="break-words text-text-2">
          We sent an email to {email}. Open its link to continue, then sign in. Nothing after a few
          minutes? Look in your spam folder, or{" "}
          <a href="/confirm-email" className="underline underline-offset-3">
            get a new link
          </a>
          .
        </p>
        <Button
          size="lg"
          onClick={() => {
            setMustConfirm(false);
            setNew(false);
          }}
        >
          Back to sign in
        </Button>
      </div>
    );
  }
  return (
    <form ref={form} onSubmit={submit} noValidate className="grid w-full max-w-80 gap-4">
      {!again && (
        <h1 className="mb-2 font-semibold text-xl">
          {isNew ? "Create your account" : "Sign in to Picassio"}
        </h1>
      )}
      {!again && window.location.pathname === "/join" && (
        <p className="text-text-2">
          You have an invitation to a project. {isNew ? "Create the account" : "Sign in"} with the
          address it was sent to.
        </p>
      )}
      <Field label="Email" error={error?.field === "email" ? error.text : null}>
        <Input
          size="lg"
          type="email"
          name="email"
          autoComplete="email"
          autoFocus={!again}
          readOnly={!!again}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <Field
        label="Password"
        hint={isNew ? `At least ${MIN_PASSWORD} characters.` : undefined}
        error={error?.field === "password" ? error.text : null}
      >
        <Input
          size="lg"
          type="password"
          name="password"
          autoComplete={isNew ? "new-password" : "current-password"}
          autoFocus={!!again}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>
      {!isNew && (
        <a
          href="/forgot-password"
          // In a tab of its own, because leaving this page would lose the edits.
          target={again && "_blank"}
          className="justify-self-start text-text-2 underline underline-offset-3 touch:py-3"
        >
          Forgot password?
        </a>
      )}
      {isNew && setup.data?.confirmFirst === false && (
        <p className="text-text-2">
          This server cannot send email. Keep your password safe: if you forget it, only the person
          who runs the server can help.
        </p>
      )}
      <Button type="submit" look="primary" size="lg" busy={busy}>
        {isNew ? "Create account" : "Sign in"}
      </Button>
      {setup.data?.google && (
        <Button size="lg" onClick={withGoogle}>
          Continue with Google
        </Button>
      )}
      {!again && (
        <p className="text-text-2">
          {isNew ? "Already have an account?" : "New here?"}{" "}
          <button
            type="button"
            className="font-medium text-text-1 underline underline-offset-3 touch:py-3"
            onClick={() => {
              setNew(!isNew);
              setError(null);
            }}
          >
            {isNew ? "Sign in" : "Create an account"}
          </button>
        </p>
      )}
    </form>
  );
}
