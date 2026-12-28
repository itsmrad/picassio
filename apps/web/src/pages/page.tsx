import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { helpAction } from "../help/help-dialog.tsx";
import { auth } from "../lib/api.ts";
import { themeActions, useTheme } from "../lib/theme.ts";
import { settingsActions } from "../settings/names.ts";
import { Button } from "../ui/button.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Menu, menuItem } from "../ui/menu.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";
import { useProjectFinder } from "./project-finder.ts";

export async function signOut() {
  const { error } = await auth.signOut().catch(() => ({ error: true }));
  if (error) {
    toast("You are still signed in. Check your connection, then try again.", { kind: "error" });
  }
}

interface PageProps {
  children: ReactNode;
  wide?: boolean;
  /** Nobody is signed in, so there is no account to show. */
  visitor?: boolean;
}

/** The frame of every page except the editor. */
export function Page({ children, wide, visitor }: PageProps) {
  useEffect(focusHeading, []);
  return (
    <div className="flex h-full flex-col bg-bg-1">
      <header className="flex h-11 shrink-0 items-center gap-1 border-line border-b px-4">
        <Link
          href="/"
          className="inline-flex h-7 items-center rounded-clip font-semibold touch:h-11"
        >
          Picassio
        </Link>
        <span className="flex-1" />
        {!visitor && (
          <>
            <Link
              href="/styles"
              className="inline-flex h-7 items-center touch:h-11 rounded-control px-3 font-medium text-text-2 hover:bg-bg-3 hover:text-text-1"
            >
              Styles
            </Link>
            <AccountMenu />
          </>
        )}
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
  // The menu shows which theme is on.
  useTheme((s) => s.theme);
  const settings = { label: "Settings", group: "Account", run: () => go("/settings") };
  const leave = { label: "Sign out", group: "Account", run: () => void signOut() };
  useActions([
    { label: "All projects", group: "Projects", run: () => go("/") },
    { label: "Make clips from a long video", group: "Projects", run: () => go("/clips") },
    { label: "Bin", group: "Projects", run: () => go("/bin") },
    { label: "Styles", group: "Projects", run: () => go("/styles") },
    settings,
    ...settingsActions(go),
    leave,
  ]);
  useProjectFinder(go);
  return (
    <Menu
      align="end"
      items={[
        { heading: data?.user.email ?? "" },
        menuItem(settings),
        menuItem(helpAction),
        { label: "Theme", items: themeActions.map(menuItem) },
        "separator",
        menuItem(leave),
      ]}
    >
      <Button look="quiet">
        Account <ChevronDown aria-hidden className="size-3!" />
      </Button>
    </Menu>
  );
}
