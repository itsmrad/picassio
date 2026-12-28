import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { auth } from "../lib/api.ts";
import { setTheme, THEMES, useTheme } from "../lib/theme.ts";
import { Button } from "../ui/button.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Menu } from "../ui/menu.tsx";
import { toast } from "../ui/toast.tsx";

export async function signOut() {
  const { error } = await auth.signOut().catch(() => ({ error: true }));
  if (error) {
    toast("You are still signed in. Check your connection, then try again.", { kind: "error" });
  }
}

/** The frame of every page except the editor. */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  useEffect(focusHeading, []);
  return (
    <div className="flex h-full flex-col bg-bg-1">
      <header className="flex h-11 shrink-0 items-center gap-1 border-line border-b px-4">
        <Link
          href="/"
          className="inline-flex h-7 items-center rounded-clip font-semibold max-md:h-11"
        >
          Picassio
        </Link>
        <span className="flex-1" />
        <Link
          href="/styles"
          className="inline-flex h-7 items-center max-md:h-11 rounded-control px-3 font-medium text-text-2 hover:bg-bg-3 hover:text-text-1"
        >
          Styles
        </Link>
        <AccountMenu />
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        {/* The same left edge on every page, so that the title stays put from one to the next. */}
        <div className="mx-auto max-w-300 px-4 py-8 sm:px-6 min-[1680px]:max-w-400">
          <div className={wide ? undefined : "max-w-208"}>{children}</div>
        </div>
      </main>
    </div>
  );
}

function AccountMenu() {
  const [, go] = useLocation();
  const { data } = auth.useSession();
  const theme = useTheme((s) => s.theme);
  return (
    <Menu
      align="end"
      items={[
        { heading: data?.user.email ?? "" },
        { label: "Settings", onSelect: () => go("/settings") },
        {
          label: "Theme",
          items: THEMES.map(({ value, label }) => ({
            label,
            checked: theme === value,
            onSelect: () => setTheme(value),
          })),
        },
        "separator",
        { label: "Sign out", onSelect: () => void signOut() },
      ]}
    >
      <Button look="quiet">
        Account <ChevronDown aria-hidden className="size-3!" />
      </Button>
    </Menu>
  );
}
