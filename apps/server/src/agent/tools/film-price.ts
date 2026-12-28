import type { Answering } from "../../ai/ai.ts";
import { filmCost, filmLimit, filmRest, whyNoFilm } from "../../ai/catalog.ts";
import type { ChatOffer } from "../../db/schema.ts";
import { AppError } from "../../errors.ts";
import { type EditSession, TURN_LIMIT_USD } from "../session.ts";
import {
  alreadyStopped,
  LimitReached,
  NeedsYes,
  offerFor,
  refuseWhileClosed,
  roundUp,
  wordsOfFilm,
} from "./plan.ts";
import { beginsFilm, FILM_TOOLS } from "./scenes.ts";
import type { AgentTool } from "./tool.ts";
import { dollars } from "./waiting.ts";

/**
 * Refuses a film that this model cannot make, or that would pass the limit while nobody has agreed to
 * its price. Only for a model that is paid by its words.
 */
export function filmGate(session: EditSession, { info, paidBy }: Answering, leftUsd: number) {
  const { filmBudget } = session;
  // Told before, also to somebody who set a higher limit or none.
  const isDear = filmLimit(info) > Math.min(session.answerUsd ?? TURN_LIMIT_USD, TURN_LIMIT_USD);
  return async ({ name }: AgentTool, input: Record<string, unknown>) => {
    const isOfFilm = FILM_TOOLS.includes(name);
    const why = isOfFilm
      ? whyNoFilm(info)
      : name === "look" && info.sees === false && `${info.label} cannot see pictures.`;
    if (why) {
      const text = `${why} Tell the user so in one sentence, and that another model can be picked under the message.`;
      throw new AppError(422, "model_cannot", text);
    }
    if (!isOfFilm) return;
    if (await beginsNewFilm(session, name, input)) {
      if (!isDear) return;
      if (paidBy === "platform") {
        const text = `A 3D film of 40 seconds usually costs about ${dollars(filmCost(info))} with ${info.label}, and this server pays at most ${dollars(TURN_LIMIT_USD)} for one message. Tell the user to add their own key in Settings, or to pick a cheaper model.`;
        throw new AppError(402, "platform_limit", text);
      }
      refuseWhileClosed(session);
      const line = { label: "Film", text: "A 3D film of about 40 seconds" };
      const offer = await offerFor(session, { lines: [line], make: [], film: true });
      session.waitsForYes = true;
      throw new NeedsYes("needs_yes", BEGIN_AFTER_YES, offer);
    }
    if (filmBudget && !leftUsd) {
      if (session.isOverLimit) throw alreadyStopped();
      session.isOverLimit = true;
      throw new LimitReached(filmBudget.limitUsd, restOfFilm(session, info));
    }
  };
}

const BEGIN_AFTER_YES =
  "Not begun, because the user has to agree to the price of the film first.\nThey see the price with a button. End your answer now, in one short sentence without numbers.";

/** A yes is for one film. What is left of it repairs that film, but does not begin the next one. */
async function beginsNewFilm(session: EditSession, tool: string, input: Record<string, unknown>) {
  if (!(await beginsFilm(session, tool, input))) return false;
  const { filmBudget, services, options } = session;
  if (!filmBudget) return true;
  const scenes = await services.scenes.list(options.ownerId, options.projectId);
  const agreed = filmBudget.createdAt;
  return scenes.some((s) =>
    s.name === input.scene ? s.assetId && s.createdAt > agreed : s.updatedAt > agreed,
  );
}

/** For a film that stopped at its limit: one button for the rest of it. */
export function restOfFilm({ filmBudget }: EditSession, info: Answering["info"]): ChatOffer {
  const { usd, mostUsd } = filmRest(info);
  return {
    ...{ kind: "more", lines: [], notes: [], status: "open", usd },
    items: [wordsOfFilm(info, usd, "The rest of the 3D film")],
    upToUsd: roundUp(mostUsd),
    budgetId: filmBudget?.id,
  };
}
