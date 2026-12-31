import { type Context, Hono } from "hono";
import { madeHere } from "../access/address.ts";
import { requireScope } from "../access/scope.ts";
import { makesFilms } from "../env.ts";
import { AppError } from "../errors.ts";
import { filmBuild, filmSetup, setUpFilms } from "../films/setup.ts";
import { usualMinutes } from "../films/time.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

const OTHER_COMPUTER = "Films are not set up. Do that on the computer that runs Picassio.";

/** Whether the chat can make films here, and what to do first when it cannot. */
export const filmRoutes = (services: Services) => {
  const { config } = services;
  const state = async (c: Context<AppEnv>) => {
    if (!makesFilms(config)) return { offered: false as const };
    const { building = null, failed = null } = filmBuild();
    const { missing = null } = building ? {} : await filmSetup(services);
    const here = madeHere(c);
    return {
      ...{ offered: true as const, ready: !missing && !building, building },
      // What to do is only for whoever is at this computer, and nobody else can do it.
      missing: missing && !here ? { text: OTHER_COMPUTER } : missing,
      failed: missing && here ? failed : null,
      minutes: await usualMinutes(services, c.get("userId")),
    };
  };
  return (
    new Hono<AppEnv>()
      .get("/setup", requireScope("read", "filtered"), async (c) => c.json(await state(c)))
      /** Downloads and builds what films are made in. Never for API keys. */
      .post("/setup", async (c) => {
        if (!makesFilms(config) || !madeHere(c))
          throw new AppError(403, "other_computer", OTHER_COMPUTER);
        void setUpFilms(services);
        return c.json(await state(c));
      })
  );
};
