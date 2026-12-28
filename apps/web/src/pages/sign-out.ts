import { auth } from "../lib/api.ts";
import { toast } from "../ui/toast.tsx";

/**
 * Where to go once nobody is signed in any more. Not before that: somebody signed in is sent on from
 * the sign-in page.
 */
export const afterSignOut = { goTo: "" };

export async function signOut(goTo = "") {
  const { error } = await auth.signOut().catch(() => ({ error: true }));
  if (error) {
    toast("You are still signed in. Check your connection, then try again.", { kind: "error" });
  } else afterSignOut.goTo = goTo;
}
