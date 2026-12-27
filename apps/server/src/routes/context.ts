import type { Logger } from "pino";

export interface AppEnv {
  Variables: {
    /** Set by the sign-in check, so every route behind it can rely on it. */
    userId: string;
    log: Logger;
  };
}
