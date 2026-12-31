import { AsyncLocalStorage } from "node:async_hooks";
import type { Asker } from "./asker.ts";

/**
 * Whom the work in progress is for. Jobs and runs remember both, so that they hold for what is done
 * later too: `keyId` is the API key, or undefined when a person is signed in, and what is spent counts
 * against its monthly limit. `here` says that it was asked for on the computer that runs this server.
 */
const current = new AsyncLocalStorage<{ keyId?: string; here: boolean }>();

export const currentKeyId = () => current.getStore()?.keyId;
/** No, when nobody knows: a linked subscription is for the person at this computer only. */
export const askedHere = () => current.getStore()?.here ?? false;
export const actAs = <T>(keyId: string | null | undefined, work: () => T, here = askedHere()): T =>
  current.run({ keyId: keyId ?? undefined, here }, work);

/** Who sent the request in progress, or undefined in a job, which nobody can hold open. */
const asking = new AsyncLocalStorage<Asker>();

export const currentAsker = () => asking.getStore();
/** `here`: from the computer that runs this server. */
export const askedBy = <T>(asker: Asker, here: boolean, work: () => T): T =>
  asking.run(asker, () => actAs(undefined, work, here));
