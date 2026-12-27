import type { Logger } from "pino";
import type { Access, Grant } from "../access/service.ts";

export interface AppEnv {
  Variables: {
    /** Set by the sign-in check, so every route behind it can rely on it. */
    userId: string;
    /** Set when an API key made the request instead of a signed-in person. */
    grant?: Grant;
    access: Access;
    log: Logger;
  };
}
