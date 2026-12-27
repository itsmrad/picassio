/** For this long, a removed project can be restored, and undo can bring removed media back. */
export const KEEP_REMOVED_DAYS = 7;

/** Things removed before this moment are gone for good. */
export const keptSince = (now = Date.now()) => new Date(now - KEEP_REMOVED_DAYS * 24 * 3600_000);
