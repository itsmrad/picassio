import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { ApiError, api, auth, read } from "../lib/api.ts";
import { afterSignOut } from "../pages/sign-out.ts";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { toast } from "../ui/toast.tsx";
import { Loaded, Problem } from "./parts.tsx";

const getAccount = () => read(api.account.$get());
type Account = Awaited<ReturnType<typeof getAccount>>;

const count = (n: number, one: string, many = `${one}s`) => n > 0 && `${n} ${n === 1 ? one : many}`;
const whatGoes = (account: Account) =>
  [
    count(account.projects, "project"),
    count(account.episodes, "episode"),
    count(account.files, "file"),
    count(account.exports, "exported video or file", "exported videos and files"),
    count(account.styles, "style"),
    count(account.links, "public link"),
    count(account.apiKeys, "API key"),
    count(account.providerKeys, "saved provider key"),
    count(account.webhooks, "webhook"),
    "Your chats, history, name, and email address, and the comments in your projects",
  ].filter((line) => line !== false);

/** What they wrote and did not send is kept in the browser, which somebody else may use next. */
function forgetWords() {
  try {
    for (const kept of [localStorage, sessionStorage])
      for (const key of Object.keys(kept))
        if (/^picassio\.(chat|brief|landing)\./.test(key)) kept.removeItem(key);
  } catch {}
}

export function DeleteAccount({ email }: { email: string | undefined }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="grid justify-items-start gap-3 border-line border-t pt-8">
      <h2 className="font-semibold">Delete account</h2>
      <p className="text-text-2">Deletes your account and everything in it.</p>
      <Button look="danger" onClick={() => setOpen(true)}>
        Delete account
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Delete your account?"
        description={`Everything in ${email ?? "your account"} goes for good. Nobody can bring it back.`}
      >
        {open && <Form onClose={() => setOpen(false)} />}
      </Dialog>
    </section>
  );
}

function Form({ onClose }: { onClose(): void }) {
  const account = useQuery({ queryKey: ["account"], queryFn: getAccount, gcTime: 0 });
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (account.data?.proof === "password" && !password)
      return setError(new ApiError(0, "wrong_password", "Enter your password."));
    if (account.data?.proof === "email" && !email.trim())
      return setError(new ApiError(0, "wrong_email", "Enter your email address."));
    setBusy(true);
    setError(null);
    try {
      await read(api.account.delete.$post({ json: { password, email } }));
    } catch (problem) {
      setError(problem as ApiError);
      setBusy(false);
      // Too long ago since they signed in. The answer now says to do that first.
      return void account.refetch();
    }
    forgetWords();
    toast("Your account is deleted.");
    afterSignOut.goTo = "/";
    // Clears the cookie, and leads out of the app.
    await auth.signOut().catch(() => {});
    auth.$store.notify("$sessionSignal");
  };
  const signInAgain = () =>
    auth.signIn.social({ provider: "google", callbackURL: window.location.href });

  return (
    <Loaded query={account} what="account">
      {(data) => {
        const wrong = error?.code === "wrong_password" || error?.code === "wrong_email";
        return (
          <form onSubmit={submit} noValidate className="grid gap-4">
            <ul aria-label="What is deleted" className="list-disc pl-5">
              {whatGoes(data).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {data.others > 0 && (
              <p>
                {data.others === 1 ? "Another person works" : "Other people work"} in your projects.
                They lose these projects too.
              </p>
            )}
            {data.staying > 0 && (
              <p>What you added to other people's projects stays with them, without your name.</p>
            )}
            <p className="text-text-2">
              Work in progress stops first. We keep only what your AI calls cost this server,
              without your name or anything you made, because its spending limit counts them.
            </p>
            {data.proof === "password" && (
              <Field label="Your password" error={wrong ? error.message : null}>
                <Input
                  size="lg"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </Field>
            )}
            {data.proof === "email" && (
              <Field
                label="Your email address"
                hint="Type it to confirm."
                error={wrong ? error.message : null}
              >
                <Input
                  size="lg"
                  type="email"
                  autoComplete="off"
                  autoFocus
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </Field>
            )}
            {data.proof === "sign-in" && (
              <p>Sign in again first, so that we know it is you. Then come back here.</p>
            )}
            {!wrong && <Problem error={error} />}
            <div className="flex justify-end gap-2">
              <Button onClick={onClose}>Cancel</Button>
              {data.proof === "sign-in" ? (
                <Button look="primary" onClick={signInAgain}>
                  Continue with Google
                </Button>
              ) : (
                <Button type="submit" look="danger" busy={busy}>
                  Delete everything
                </Button>
              )}
            </div>
          </form>
        );
      }}
    </Loaded>
  );
}
