import { z } from "zod";
import { filmCost, filmLimit, filmRest, type LanguageModelInfo } from "../../ai/catalog.ts";
import type { ChatOffer, OfferItem } from "../../db/schema.ts";
import { AppError } from "../../errors.ts";
import { MADE, type Ready, whatIsReady } from "../../generate/ready.ts";
import { GenerateRequest, MediaKind } from "../../generate/request.ts";
import type { EditSession } from "../session.ts";
import { defineTool } from "./tool.ts";
import { dollars } from "./waiting.ts";

/** For a picture or a voice that is made again. */
const ROOM = 1.25;
/** Of those made at the same time, how many can have the most that they may cost set aside. */
const AT_ONCE = 3;
/** Nobody should agree to more than this with one press. */
const MOST_USD = 50;
/** A voice reads about this many letters in a second. */
const LETTERS_A_SECOND = 15;
/** Films are 30 to 45 seconds long, unless somebody asks for more. */
const FILM_SECONDS = 40;

/** Up to the next ten cents, so that the number on the button is easy to read. */
export const roundUp = (usd: number) => Math.ceil(Math.round(usd * 1000) / 100) / 10;

const Item = z.object({
  kind: MediaKind,
  count: z.number().int().min(1).max(100),
  seconds: z.number().min(0.5).max(600).optional().describe("Of each one. Leave out for pictures"),
  model: z.string().max(100).optional().describe("Leave out for the usual one"),
});

export const showPlan = defineTool({
  name: "show_plan",
  title: "Writing the plan",
  description:
    "Show the user a plan with its price, and a button to agree. Use it before you make a whole new video, or whenever new media will cost more than one message may spend. The price is worked out here, from what can be made now: do not write prices yourself. Then end your answer: only their press on the button sets the limit, and you are asked to go on after it. Call it again when they want the plan changed.",
  outside:
    "Work out what a plan costs, from what can be made now. Show the user the plan and the price, and wait for their yes before you make anything.",
  input: z.object({
    lines: z
      .array(z.object({ label: z.string().min(1).max(30), text: z.string().min(1).max(600) }))
      .min(1)
      .max(8)
      .describe("Such as First line, Story, Who, Look, Length, and I assumed. Short and plain"),
    make: z
      .array(Item)
      .max(12)
      .describe(
        "Everything that a service has to make. Empty when drawn or 3D scenes and library sounds are enough",
      ),
    film: z
      .boolean()
      .default(false)
      .describe("True when it is told in 3D scenes. Its voices are then counted for you"),
  }),
  does: "read",
  async run(session, plan) {
    const offer = await offerFor(session, plan);
    const { items, notes, usd, upToUsd } = offer;
    const price = items.length
      ? `about ${dollars(usd)}, never more than ${dollars(upToUsd)}`
      : "nothing to pay";
    if (session.options.actor) {
      const each = Number.isFinite(session.limitUsd)
        ? `Each call of generate_media may spend ${dollars(session.limitUsd)}.`
        : "The user set no limit for each call of generate_media.";
      return { text: [...planLines(offer), `Price: ${price}. ${each}`].join("\n") };
    }
    session.waitsForYes = true;
    return {
      text: `The user sees the plan, with its price: ${price}. ${notes.join(" ")}\nEnd your answer now, in one short sentence. Nothing can be made before they press the button.`,
      said: "Wrote the plan",
      offer,
    };
  },
});

interface Plan {
  lines: ChatOffer["lines"];
  make: z.output<typeof Item>[];
  film: boolean;
}

/** One price for all of it, worked out from what can be made now. */
export async function offerFor(
  session: EditSession,
  { lines, make, film }: Plan,
): Promise<ChatOffer> {
  const ready = await whatIsReady(session.services, session.options.ownerId);
  const possible = make.filter(({ kind }) => !ready[kind].problem);
  const missing = [...new Set(make.map(({ kind }) => ready[kind].problem))].filter(
    (problem) => problem !== undefined,
  );
  if (!possible.length && missing.length && !film) throw new AppError(422, "no_key", missing[0]!);
  // The voices of a film are part of it, whether or not the plan names them.
  if (film && !ready.voice.problem && !make.some(({ kind }) => kind === "voice")) {
    possible.push({ kind: "voice", count: 1, seconds: FILM_SECONDS });
  }
  const prices = await Promise.all(possible.map((item) => priced(session, item, ready)));
  const media = prices.reduce((sum, { item }) => sum + item.usd, 0);
  const words = film ? priceOfWords(session) : undefined;
  const items = [...(words?.item ? [words.item] : []), ...prices.map(({ item }) => item)];
  const usd = media + (words?.item?.usd ?? 0);
  // Without this, an order that sets aside more than it usually costs could never start.
  const mostMedia = Math.max(media * ROOM, media + Math.max(0, ...prices.map((p) => p.more)));
  const upToUsd = roundUp(mostMedia + (words?.mostUsd ?? 0));
  if (upToUsd > MOST_USD) {
    const text = `This would cost about ${dollars(usd)}, and one plan can cost ${dollars(MOST_USD)}. Make it shorter, or plan the first part only.`;
    throw new AppError(402, "too_expensive", text);
  }
  const { subscription, propose } = session.options;
  const notes = [
    ...missing.map((problem) => `Not possible now. ${problem}`),
    ...(words?.note ? [words.note] : []),
    ...risks(items),
    ...(propose ? ["After your yes I edit the video directly. You can undo it."] : []),
  ];
  const free = subscription
    ? `Script, scenes, captions, and library music: your ${subscription} plan`
    : undefined;
  return { kind: "plan", lines, items, free, notes, usd, upToUsd, status: "open" };
}

/** What the model writes for a film, when the person pays for its words. */
function priceOfWords({ options: { thinker } }: EditSession) {
  if (thinker?.paidBy !== "user") return;
  const { info } = thinker;
  if (info.priceUnknown) {
    return {
      note: `What ${info.label} charges for its answers is not known here, so it is not counted.`,
    };
  }
  const what = `Writing and checking a 3D film of about ${FILM_SECONDS} s`;
  return { item: wordsOfFilm(info, filmCost(info), what), mostUsd: filmLimit(info) };
}

export const wordsOfFilm = (info: LanguageModelInfo, usd: number, what: string): OfferItem => ({
  ...{ kind: "words", count: 1, usd, model: info.id },
  what: `${what}, with ${info.label}`,
});

async function priced(
  session: EditSession,
  { kind, count, seconds, model }: z.output<typeof Item>,
  ready: Record<MediaKind, Ready>,
): Promise<{ item: OfferItem; more: number }> {
  const found = ready[kind].models.find((m) => m.id === model);
  const isVoice = kind === "voice";
  const request = GenerateRequest.parse({
    kind,
    // What it says does not change the price, except for a voice, which costs by the letter.
    prompt: "a".repeat(isVoice ? Math.ceil((seconds ?? 30) * LETTERS_A_SECOND) : 1),
    model: found?.ready ? found.id : undefined,
    durationMs: isVoice || !seconds ? undefined : Math.round(seconds * 1000),
    projectId: session.options.projectId,
  });
  const one = await session.services.generate.estimateMost(request, session.options.ownerId);
  const { label } = ready[kind].models.find((m) => m.id === one.model)!;
  const long = seconds && kind !== "image" ? ` of ${seconds} s` : "";
  const what = `${howMany(kind, count)}${long}, with ${label}`;
  const more = (one.mostUsd - one.usd) * Math.min(count, AT_ONCE);
  return { item: { kind, count, what, usd: one.usd * count, model: one.model }, more };
}

const ONE: Record<MediaKind, string> = {
  image: "picture",
  video: "video clip",
  voice: "voice",
  music: "piece of music",
  sfx: "sound effect",
};

const howMany = (kind: MediaKind, count: number) =>
  `${count} ${count === 1 ? ONE[kind] : MADE[kind]}`;

/** Said before anything is paid. */
function risks(items: OfferItem[]) {
  const clips = items.filter((i) => i.kind === "video").reduce((sum, i) => sum + i.count, 0);
  const pictures = items.some((i) => i.kind === "image");
  return clips > 1 && !pictures
    ? ["Each clip is made by itself, so faces and clothes can change from one to the next."]
    : [];
}

export const planLines = ({ lines, items, free, notes }: ChatOffer) => [
  ...lines.map(({ label, text }) => `${label}: ${text}`),
  ...items.map(({ what, usd }) => `To make: ${what}, about ${dollars(usd)}`),
  ...(free ? [free] : []),
  ...notes,
];

/** Only the person can answer this one. Holds what they can press to go on. */
export class NeedsYes extends AppError {
  readonly offer: ChatOffer;
  constructor(code: string, message: string, offer: ChatOffer) {
    super(402, code, message);
    this.offer = offer;
  }
}

/** Work stopped at its limit. */
export class LimitReached extends NeedsYes {
  constructor(limitUsd: number, offer: ChatOffer) {
    const why = limitUsd
      ? `Stopped at the limit of ${dollars(limitUsd)}.`
      : "This costs money, and the plan did not.";
    super("run_limit", `${why} What is made so far is kept.\n${AFTER_LIMIT}`, offer);
  }
}
const AFTER_LIMIT =
  "Order nothing more. Use what is made, say what is done and what is left, and end your answer. The user has a button to go on.";
export const alreadyStopped = () =>
  new AppError(402, "run_limit", `Not ordered, because the limit is reached.\n${AFTER_LIMIT}`);

const WAITS_FOR_YES =
  'Nothing was made, because the plan waits for a yes.\nOnly the button under the plan agrees to its price: ask the user to press it, or to press "Not now" if they do not want the plan. If they want something else, call show_plan with that.';
const NOT_YET =
  "Not ordered yet, because the price of what is being made is not known for certain.\nCall progress until something is finished, then order this again.";

/** For every tool that costs something: refuses while a plan waits, and at the limit. */
export function refuseWhileClosed(session: EditSession) {
  if (session.waitsForYes) throw new AppError(409, "waits_for_yes", WAITS_FOR_YES);
  if (session.isOverLimit) throw alreadyStopped();
}

/** The same, and when `next` costs more than is left. It may need `mostUsd` until its price is known. */
export async function checkLimit(session: EditSession, next: OfferItem, mostUsd = next.usd) {
  if (!mostUsd) return;
  refuseWhileClosed(session);
  const { actor, budget } = session.options;
  // A program outside has no chat to show a button in. Its limit is for each call.
  if (actor) {
    if (next.usd <= session.limitUsd) return;
    const text = `This would cost about ${dollars(next.usd)}. One call may spend ${dollars(session.limitUsd)}. Make it shorter, or do it in the editor.`;
    throw new AppError(402, "too_expensive", text);
  }
  if ((await session.mediaSpent()) + mostUsd <= session.limitUsd) return;
  const mayFit = mostUsd > next.usd && next.usd < session.limitUsd;
  if (budget && mayFit && (await session.services.spending.isWaiting(budget.id))) {
    throw new AppError(409, "not_yet", NOT_YET);
  }
  session.isOverLimit = true;
  throw await limitReached(session, next, mostUsd);
}

/** Enough for the rest of the plan, or without one for a few more like this. */
async function limitReached(session: EditSession, next: OfferItem, mostUsd: number) {
  const { budget } = session.options;
  const made = budget ? await session.services.spending.countOf(budget.id) : {};
  const rest = (budget?.items ?? []).flatMap((item) => {
    const done = Math.min(item.count, made[item.kind] ?? 0);
    made[item.kind] = (made[item.kind] ?? 0) - done;
    const count = item.count - done;
    if (!count || item.kind === "other" || item.kind === "words") return [];
    const what = `${howMany(item.kind, count)}${item.what.slice(howMany(item.kind, item.count).length)}`;
    return [{ ...item, count, what, usd: (item.usd / item.count) * count }];
  });
  const left = rest.reduce((sum, item) => sum + item.usd, 0);
  const usd = Math.max(left, next.usd);
  const { filmBudget } = session;
  const info = filmBudget && session.options.thinker!.info;
  const words = info && filmRest(info);
  const most = Math.max(usd * ROOM, usd + mostUsd - next.usd);
  const more = roundUp(most + (words?.mostUsd ?? 0));
  const items = rest.length ? rest : [next];
  return new LimitReached(session.limitUsd, {
    ...{ kind: "more", lines: [], notes: [], status: "open", usd: usd + (words?.usd ?? 0) },
    items: words ? [...items, wordsOfFilm(info, words.usd, "The rest of the 3D film")] : items,
    upToUsd: budget ? more : Math.max(more, session.limitUsd),
    budgetId: budget?.id,
  });
}
