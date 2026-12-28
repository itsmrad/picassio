import { AsyncLocalStorage } from "node:async_hooks";
import type { Asker } from "./asker.ts";

/**
 * The API key behind the work in progress, or undefined when a person is signed in. Jobs remember
 * it, so money spent later still counts against the key's monthly limit.
 */
const current = new AsyncLocalStorage<string | undefined>();

export const currentKeyId = () => current.getStore();
export const actAs = <T>(keyId: string | null | undefined, work: () => T): T =>
  current.run(keyId ?? undefined, work);

/** Who sent the request in progress, or undefined in a job, which nobody can hold open. */
const asking = new AsyncLocalStorage<{ asker: Asker; here: boolean }>();

export const currentAsker = () => asking.getStore()?.asker;
/** `here`: from the computer that runs this server. */
export const askedBy = <T>(asker: Asker, here: boolean, work: () => T): T =>
  asking.run({ asker, here }, work);
/** Whether the request in progress came from another computer. */
export const askedElsewhere = () => asking.getStore()?.here === false;
