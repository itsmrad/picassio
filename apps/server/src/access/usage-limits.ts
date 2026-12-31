import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database, Db, Tx } from "../db/client.ts";
import { aiSettings } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";
import { type Asker, lockAsker } from "./asker.ts";

/** null: no limit. */
const count = (most: number) => z.int().min(1).max(most).nullable();
const dollars = z.number().min(0.05).max(100_000).nullable();

const Program = z.strictObject({
  steps: count(100_000).describe("Uses of a tool in one answer."),
  answers: count(100).describe("Answers written at the same time."),
  exports: count(100).describe("Exports that one message starts."),
  waiting: count(1000).describe("Pieces of work that are made or wait at the same time."),
  perMinute: count(10_000).describe("Requests a minute to make or export something."),
});
const Money = z.strictObject({
  perMessage: dollars.describe("Dollars that one message may cost before you agree to more."),
  perMonth: dollars.describe("Dollars that your own keys may cost in a month."),
});
const LEVELS = ["low", "normal", "high", "unlimited", "own"] as const;

type ProgramLimits = z.infer<typeof Program>;
type MoneyLimits = z.infer<typeof Money>;

const PROGRAM_LEVELS = {
  low: { steps: 40, answers: 1, exports: 1, waiting: 4, perMinute: 10 },
  normal: { steps: 150, answers: 3, exports: 2, waiting: 16, perMinute: 60 },
  high: { steps: 500, answers: 8, exports: 10, waiting: 64, perMinute: 240 },
  unlimited: { steps: null, answers: null, exports: null, waiting: null, perMinute: null },
} satisfies Record<string, ProgramLimits>;
const MONEY_LEVELS = {
  low: { perMessage: 0.6, perMonth: 10 },
  // A message as it always was. Nobody had a limit for the month.
  normal: { perMessage: 1.5, perMonth: null },
  high: { perMessage: 6, perMonth: null },
  unlimited: { perMessage: null, perMonth: null },
} satisfies Record<string, MoneyLimits>;
export const USAGE_LEVELS = { program: PROGRAM_LEVELS, money: MONEY_LEVELS };

/** What a person chose. `own` numbers stay when they try a level. */
export const UsageChoice = z.strictObject({
  program: z.strictObject({
    level: z.enum(LEVELS).default("unlimited"),
    own: Program.default(PROGRAM_LEVELS.normal),
    /** Percent. */
    stopAtPlanLeft: z.int().min(1).max(90).nullable().default(null),
  }),
  money: z.strictObject({
    level: z.enum(LEVELS).default("normal"),
    own: Money.default(MONEY_LEVELS.normal),
  }),
});
export type UsageChoice = z.infer<typeof UsageChoice>;
const NOTHING_CHOSEN = UsageChoice.parse({ program: {}, money: {} });

export interface UsageLimits {
  program: ProgramLimits & { stopAtPlanLeft: number | null };
  money: MoneyLimits;
}

export function limitsOf({ program, money }: UsageChoice): UsageLimits {
  return {
    program: {
      ...(program.level === "own" ? program.own : PROGRAM_LEVELS[program.level]),
      stopAtPlanLeft: program.stopAtPlanLeft,
    },
    money: money.level === "own" ? money.own : MONEY_LEVELS[money.level],
  };
}

/** Of one message: what the answer itself may cost, and what is made for it. Together, all of it. */
export const splitMessage = (perMessage: number | null) => ({
  answerUsd: perMessage === null ? undefined : perMessage / 3,
  mediaUsd: perMessage === null ? undefined : (perMessage * 2) / 3,
});

/** At a limit that the person set. The chat shows a button to Settings with it. */
export const YOUR_LIMIT = "your_limit";
export const atYourLimit = (what: string, status: 402 | 429 = 429) =>
  new AppError(status, YOUR_LIMIT, `Stopped at your limit of ${what}. Change it in Settings.`);

export async function choiceOf(db: Db | Tx, ownerId: string): Promise<UsageChoice> {
  const [row] = await db
    .select({ limits: aiSettings.limits })
    .from(aiSettings)
    .where(eq(aiSettings.ownerId, ownerId));
  return row?.limits ?? NOTHING_CHOSEN;
}
export const usageLimitsOf = async (db: Db | Tx, ownerId: string) =>
  limitsOf(await choiceOf(db, ownerId));

const hasNoEnd = (choice: UsageChoice) => {
  const { perMessage, perMonth } = limitsOf(choice).money;
  return perMessage === null && perMonth === null;
};

/** Saves the choice. Money without any limit needs a yes of its own. */
export async function saveUsageLimits(
  { db }: Database,
  asker: Asker,
  choice: UsageChoice,
  spendsRealMoney: boolean,
) {
  const ownerId = asker.userId;
  await db.transaction(async (tx) => {
    await lockAsker(tx, asker);
    if (hasNoEnd(choice) && !hasNoEnd(await choiceOf(tx, ownerId)) && !spendsRealMoney) {
      const text =
        "Without a limit, one message can spend any amount of real money. Agree to that first.";
      throw new AppError(409, "needs_yes", text);
    }
    await tx
      .insert(aiSettings)
      .values({ ownerId, limits: choice })
      .onConflictDoUpdate({ target: aiSettings.ownerId, set: { limits: choice } });
  });
}

/** What whoever runs this server allows each person. Nothing on one's own computer, unless it is set. */
export const machineLimit = ({ LOCAL_AGENTS }: Config, set: number | undefined, usual: number) =>
  set ?? (LOCAL_AGENTS ? Number.POSITIVE_INFINITY : usual);
