import { type ComponentType, type FormEvent, useEffect, useRef, useState } from "react";
import { Link, Redirect } from "wouter";
import { auth } from "../lib/api.ts";
import { setTheme, THEMES, useTheme } from "../lib/theme.ts";
import { ApiKeys } from "../settings/api-keys.tsx";
import { Connect } from "../settings/connect.tsx";
import { DeleteAccount } from "../settings/delete-account.tsx";
import { SETTINGS, type SettingsId } from "../settings/names.ts";
import { ProgramToken } from "../settings/program-token.tsx";
import { ProviderKeys } from "../settings/provider-keys.tsx";
import { Spending } from "../settings/spending.tsx";
import { UsageLimits } from "../settings/usage-limits.tsx";
import { Webhooks } from "../settings/webhooks.tsx";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { Segmented } from "../ui/segmented.tsx";
import { toast } from "../ui/toast.tsx";
import { usePageTitle } from "../ui/use-page-title.ts";
import { Page, signOut } from "./page.tsx";

const SECTIONS: Record<SettingsId, ComponentType> = {
  account: Account,
  appearance: Appearance,
  "your-keys": ProviderKeys,
  "usage-limits": UsageLimits,
  spending: Spending,
  "api-keys": ApiKeys,
  webhooks: Webhooks,
  connect: () => (
    <>
      <ProgramToken />
      <Connect />
    </>
  ),
};

export function SettingsPage({ section }: { section?: string }) {
  const chosen = SETTINGS.find(({ id }) => id === (section ?? "account"));
  const nav = useRef<HTMLElement>(null);
  // On a phone the list is wider than the screen.
  useEffect(() => {
    nav.current
      ?.querySelector(`[href="/settings/${chosen?.id}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [chosen?.id]);
  usePageTitle(chosen ? `${chosen.label}, Settings` : "Settings");
  if (!chosen) return <Redirect to="/settings" replace />;
  const Section = SECTIONS[chosen.id];
  return (
    <Page>
      <h1 tabIndex={-1} className="mb-6 font-semibold text-xl">
        Settings
      </h1>
      <div className="flex gap-x-10 gap-y-6 max-md:flex-col">
        <nav
          ref={nav}
          aria-label="Settings"
          className="flex shrink-0 gap-0.5 overflow-x-auto md:w-44 md:flex-col"
        >
          {SETTINGS.map(({ id, label }) => (
            <Link
              key={id}
              href={`/settings/${id}`}
              aria-current={id === chosen.id ? "page" : undefined}
              className={cx(
                "flex items-center whitespace-nowrap rounded-control px-3 py-1.5 touch:h-11 font-medium text-text-2 hover:text-text-1",
                "aria-[current=page]:bg-bg-3 aria-[current=page]:text-text-1",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="grid min-w-0 flex-1 content-start gap-8">
          <Section />
        </div>
      </div>
    </Page>
  );
}

function Appearance() {
  const theme = useTheme((s) => s.theme);
  return (
    <section className="grid gap-3">
      <h2 className="font-semibold">Theme</h2>
      <Segmented
        size="md"
        label="Theme"
        value={theme}
        onChange={setTheme}
        options={THEMES}
        // Wider for longer words, so each has the same room around it.
        className="max-w-90 *:flex-auto"
      />
    </section>
  );
}

function Account() {
  const { data } = auth.useSession();
  return (
    <>
      <section className="grid gap-1">
        <h2 className="font-semibold">Email</h2>
        <p className="text-text-2">{data?.user.email}</p>
      </section>
      <Password />
      <section>
        <Button onClick={() => void signOut()}>Sign out</Button>
      </section>
      <DeleteAccount email={data?.user.email} />
    </>
  );
}

const MIN_PASSWORD = 10;

function Password() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: "current" | "next"; text: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!current) return setError({ field: "current", text: "Enter your current password." });
    if (next.length < MIN_PASSWORD) {
      return setError({ field: "next", text: `Use at least ${MIN_PASSWORD} characters.` });
    }
    setBusy(true);
    setError(null);
    const { error: refused } = await auth.changePassword({
      currentPassword: current,
      newPassword: next,
      revokeOtherSessions: true,
    });
    setBusy(false);
    if (refused) {
      return setError(
        refused.code === "INVALID_PASSWORD"
          ? { field: "current", text: "This is not your current password." }
          : { field: "next", text: refused.message ?? "That did not work. Try again." },
      );
    }
    setCurrent("");
    setNext("");
    toast("Password changed. Other devices are signed out.");
  };

  return (
    <form onSubmit={submit} noValidate className="grid max-w-80 gap-4">
      <h2 className="font-semibold">Password</h2>
      <Field label="Current password" error={error?.field === "current" ? error.text : null}>
        <Input
          size="lg"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
      </Field>
      <Field
        label="New password"
        hint={`At least ${MIN_PASSWORD} characters.`}
        error={error?.field === "next" ? error.text : null}
      >
        <Input
          size="lg"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(event) => setNext(event.target.value)}
        />
      </Field>
      <Button type="submit" busy={busy} className="justify-self-start">
        Change password
      </Button>
    </form>
  );
}
