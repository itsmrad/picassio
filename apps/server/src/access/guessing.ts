import { createHmac, randomUUID } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { Limits } from "./limits.ts";

/** Wrong passwords for one account, from everyone it does not know, in any 15 minutes. */
export const GUESSES = 10;
const WINDOW_MS = 15 * 60_000;
const YEAR_S = 365 * 24 * 3600;

/**
 * Slows down guessing one account's password from many addresses. A browser that has signed in to the
 * account before carries a cookie and has a count of its own, so guessing does not shut the owner out.
 * An account that does not exist is counted the same, so the answer does not tell which ones do.
 */
export function slowGuessing() {
  const limits = new Limits();
  /** Requests that just set a new password with an emailed link, and whose account it is. */
  const resets = new WeakMap<Request, string>();
  type Context = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

  /** Names no address, because anyone at the browser can read cookie names. */
  const account = (c: Context, email: string) =>
    createHmac("sha256", c.context.secret)
      .update(`known:${email.toLowerCase()}`)
      .digest("hex")
      .slice(0, 32);
  const cookieFor = (c: Context, id: string) =>
    c.context.createAuthCookie(`known.${id}`, { maxAge: YEAR_S });
  const counted = async (c: Context, id: string) => {
    const browser = await c.getSignedCookie(cookieFor(c, id).name, c.context.secret);
    // The signature does not cover the cookie's name, so the account is in the value as well.
    if (!browser) return id;
    return browser.startsWith(`${id}.`) ? browser : id;
  };

  const plugin: BetterAuthPlugin = {
    id: "slow-guessing",
    hooks: {
      before: [
        {
          matcher: (c) => c.path === "/sign-in/email",
          handler: createAuthMiddleware(async (c) => {
            if (typeof c.body?.email !== "string") return;
            // Before the password is checked, or many at once would all pass.
            const name = await counted(c, account(c, c.body.email));
            const seconds = limits.take(name, GUESSES, WINDOW_MS);
            if (!seconds) return;
            throw new APIError(
              "TOO_MANY_REQUESTS",
              { code: "TOO_MANY_GUESSES", message: "Too many tries for this account." },
              { "x-retry-after": String(seconds) },
            );
          }),
        },
      ],
      after: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (c) => {
            const reset = c.request && resets.get(c.request);
            const email = reset ?? c.context.newSession?.user.email;
            if (!email) return;
            const id = account(c, email);
            // The link proved who this is, so guesses do not make them wait, also in another browser.
            if (reset) limits.forget(id);
            const name = await counted(c, id);
            if (c.path === "/sign-in/email") limits.giveBack(name);
            if (name !== id && !reset) return;
            const cookie = cookieFor(c, id);
            await c.setSignedCookie(
              cookie.name,
              `${id}.${randomUUID()}`,
              c.context.secret,
              cookie.attributes,
            );
          }),
        },
      ],
    },
  };

  return {
    plugin,
    /** For Better Auth's `onPasswordReset`. */
    passwordReset(email: string, request?: Request) {
      if (request) resets.set(request, email);
    },
  };
}
