import { createHmac, randomUUID } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { Limits } from "./limits.ts";

/** Tries for one account in any 15 minutes, from everyone it does not know, for each count below. */
export const GUESSES = 10;
const WINDOW_MS = 15 * 60_000;
const YEAR_S = 365 * 24 * 3600;
const SIGN_IN = "sign-in";
const SIGNED_IN = "signed-in";
/**
 * Routes that say whether a password is right, or send an email that could fill someone's inbox.
 * Each count is separate, so guessing does not stop the owner from asking for a reset.
 */
const COUNTS: Record<string, string> = {
  "/sign-in/email": SIGN_IN,
  "/change-password": SIGNED_IN,
  "/verify-password": SIGNED_IN,
  "/request-password-reset": "reset-email",
  "/send-verification-email": "confirm-email",
};

/**
 * Slows down guessing one account's password from many addresses. A browser that has signed in to the
 * account before carries a cookie and has a count of its own, so guessing does not shut the owner out.
 * An account that does not exist is counted the same, so the answer does not tell which ones do.
 */
export function slowGuessing() {
  const limits = new Limits();
  /** Requests that just set a new password with an emailed link, and whose account it is. */
  const resets = new WeakMap<Request, string>();
  /** What each request was counted under. A new password changes the name while it runs. */
  const taken = new WeakMap<Request, string>();
  type Context = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

  const digest = (c: Context, text: string) =>
    createHmac("sha256", c.context.secret).update(text).digest("hex").slice(0, 32);
  /** Names no address, because anyone at the browser can read cookie names. */
  const account = (c: Context, email: string) => digest(c, `known:${email.toLowerCase()}`);
  const cookieFor = (c: Context, id: string) =>
    c.context.createAuthCookie(`known.${id}`, { maxAge: YEAR_S });
  /**
   * How the cookie of a known browser starts. The account is in it, because the signature does not
   * cover the cookie's name. The password is in it, so that a new one makes every browser a stranger.
   */
  const known = async (c: Context, email: string) => {
    const found = await c.context.internalAdapter.findUserByEmail(email, { includeAccounts: true });
    const hash = found?.accounts.find(({ providerId }) => providerId === "credential")?.password;
    return `${account(c, email)}.${digest(c, `password:${hash ?? ""}`)}.`;
  };
  /** The browser when the account knows it, or else the account. */
  const counted = async (c: Context, email: string) => {
    const id = account(c, email);
    const browser = await c.getSignedCookie(cookieFor(c, id).name, c.context.secret);
    if (!browser) return id;
    return browser.startsWith(await known(c, email)) ? browser : id;
  };

  const plugin: BetterAuthPlugin = {
    id: "slow-guessing",
    hooks: {
      before: [
        {
          matcher: (c) => !!COUNTS[c.path ?? ""],
          handler: createAuthMiddleware(async (c) => {
            const count = COUNTS[c.path]!;
            const email =
              count === SIGNED_IN ? (await getSessionFromCtx(c))?.user.email : c.body?.email;
            if (typeof email !== "string") return;
            // Before the password is checked, or many at once would all pass.
            const name = `${count} ${await counted(c, email)}`;
            const seconds = limits.take(name, GUESSES, WINDOW_MS);
            if (c.request) taken.set(c.request, name);
            if (!seconds) return;
            throw new APIError(
              "TOO_MANY_REQUESTS",
              {
                code: "TOO_MANY_GUESSES",
                message: "Too many tries for this account. Wait 15 minutes, then try again.",
              },
              { "x-retry-after": String(seconds) },
            );
          }),
        },
      ],
      after: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (c) => {
            const { newSession, returned, session } = c.context;
            const reset = c.request && resets.get(c.request);
            const right = COUNTS[c.path] === SIGNED_IN && !isAPIError(returned);
            const email = reset ?? (newSession ?? (right ? session : null))?.user.email;
            if (!email) return;
            const id = account(c, email);
            // The link proved who this is, so guesses do not make them wait, also in another browser.
            if (reset) limits.forget(`${SIGN_IN} ${id}`);
            const name = c.request && taken.get(c.request);
            if (name) limits.giveBack(name);
            if ((await counted(c, email)) !== id) return;
            const cookie = cookieFor(c, id);
            await c.setSignedCookie(
              cookie.name,
              `${await known(c, email)}${randomUUID()}`,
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
