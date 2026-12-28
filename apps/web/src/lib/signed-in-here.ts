import { readKept } from "./kept.ts";

/** index.html and vite.config.ts read it too, before the app runs. */
const KEY = "picassio.signed-in";

/**
 * Whether somebody was signed in when this browser was here last. Only the server knows for sure, and
 * `/` cannot wait for it: with this it shows the landing page at once to a visitor, and never to
 * somebody whose projects are about to open.
 */
export const signedInHere = () => readKept<string>(KEY, "") === "yes";

export function noteSignedIn(signedIn: boolean) {
  try {
    if (signedIn) localStorage.setItem(KEY, "yes");
    else localStorage.removeItem(KEY);
  } catch {}
}
