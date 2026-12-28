/** Downloads the models that edits need, so that no test has to: npx tsx scripts/fetch-models.ts */
import { setTimeout as wait } from "node:timers/promises";
import { loadConfig } from "../src/env.ts";
import { MODEL_NAMES, Models } from "../src/smart/models.ts";

const TRIES = 5;
const models = new Models(loadConfig());
for (const name of MODEL_NAMES) {
  for (let i = 1; ; i++) {
    try {
      console.log(await models.path(name));
      break;
    } catch (error) {
      console.error(error);
      if (i === TRIES) throw error;
      await wait(i * 5000);
    }
  }
}
