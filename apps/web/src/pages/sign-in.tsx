import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, auth, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";

const MIN_PASSWORD = 10;

/** Shown at any address while signed out, so that signing in continues where the link led. */
export function SignInPage() {
  const [isNew, setNew] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: "email" | "password"; text: string } | null>(null);

  const setup = useQuery({ queryKey: ["setup"], queryFn: () => read(api.setup.$get()) });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return setError({ field: "email", text: "Enter your email address." });
    }
    if (isNew && password.length < MIN_PASSWORD) {
      return setError({ field: "password", text: `Use at least ${MIN_PASSWORD} characters.` });
    }
    setBusy(true);
    setError(null);
    const { error: refused } = isNew
      ? await auth.signUp.email({ email, password, name: email.split("@")[0]! })
      : await auth.signIn.email({ email, password });
    setBusy(false);
    if (refused) setError(explain(refused));
  };

  return (
    <main className="grid h-full place-items-center overflow-y-auto bg-bg-1 p-4">
      <form onSubmit={submit} noValidate className="grid w-full max-w-80 gap-4">
        <h1 className="mb-2 font-semibold text-xl">
          {isNew ? "Create your account" : "Sign in to Picassio"}
        </h1>
        <Field label="Email" error={error?.field === "email" ? error.text : null}>
          <Input
            size="lg"
            type="email"
            name="email"
            autoComplete="email"
            autoFocus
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
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
        <Button type="submit" look="primary" size="lg" busy={busy}>
          {isNew ? "Create account" : "Sign in"}
        </Button>
        {setup.data?.google && (
          <Button
            size="lg"
            onClick={() =>
              auth.signIn.social({ provider: "google", callbackURL: window.location.href })
            }
          >
            Continue with Google
          </Button>
        )}
        <p className="text-text-2">
          {isNew ? "Already have an account?" : "New here?"}{" "}
          <button
            type="button"
            className="font-medium text-text-1 underline underline-offset-3"
            onClick={() => {
              setNew(!isNew);
              setError(null);
            }}
          >
            {isNew ? "Sign in" : "Create an account"}
          </button>
        </p>
      </form>
    </main>
  );
}

function explain({ code, status }: { code?: string; status: number }) {
  if (code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" || code === "USER_ALREADY_EXISTS") {
    return { field: "email", text: "This email already has an account. Sign in instead." } as const;
  }
  if (code === "INVALID_EMAIL_OR_PASSWORD") {
    return { field: "password", text: "Email or password is wrong." } as const;
  }
  if (status === 429) {
    return { field: "password", text: "Too many tries. Wait a minute, then try again." } as const;
  }
  return {
    field: "password",
    text: "That did not work. Check your connection and try again.",
  } as const;
}
