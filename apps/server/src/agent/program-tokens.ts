import { and, eq } from "drizzle-orm";
import { type Asker, lockAsker } from "../access/asker.ts";
import { open, seal } from "../ai/seal.ts";
import type { Database } from "../db/client.ts";
import { providerKeys } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import {
  findProgram,
  forgetLimits,
  forgetRefusal,
  holdRefusal,
  lastLimits,
  lastRefusal,
  type OwnToken,
  type Program,
  runProgram,
} from "./programs.ts";

const CHECK_MS = 90_000;
/** The only program that takes a token. Its id is also its place among the saved keys. */
const PROGRAM = "local/claude-code";
/** What `claude setup-token` prints. */
const LOOKS_RIGHT = /^sk-ant-oat[\w-]{20,400}$/;

/**
 * Tokens that people made with `claude setup-token`, so that Claude Code answers with their own
 * subscription. They lie among the keys, but are no key of a provider: nothing here or in `ai/`
 * calls Anthropic with one. A token comes out only on its way into the program.
 */
export class ProgramTokens {
  private readonly database: Database;
  private readonly config: Config;
  private readonly checking = new Set<string>();

  constructor(database: Database, config: Config) {
    this.database = database;
    this.config = config;
  }

  /** The token this person saved for this program, or null: it uses the sign-in of the computer. */
  async find(ownerId: string, program: Program): Promise<OwnToken | null> {
    if (program.id !== PROGRAM) return null;
    const row = await this.row(ownerId);
    if (!row) return null;
    try {
      const token = open(row.sealedKey, this.config.ENCRYPTION_KEY, [ownerId, PROGRAM]);
      return { ownerId, token };
    } catch {
      const text =
        "Your saved token for Claude Code can no longer be read. Add it again in Settings.";
      throw new AppError(422, "unreadable_key", text);
    }
  }

  async has(ownerId: string, program: Program): Promise<boolean> {
    return program.id === PROGRAM && !!(await this.row(ownerId));
  }

  /** All that anyone gets to see, or null where this server runs no programs. */
  async state(ownerId: string) {
    const program = findProgram(this.config, PROGRAM);
    if (!program) return null;
    const row = await this.row(ownerId);
    return {
      saved: row && { lastFour: row.lastFour, checkedAt: row.checkedAt },
      problem: row ? lastRefusal(program, ownerId) : null,
      limits: lastLimits(program, row ? ownerId : null),
    };
  }

  /** Tries a token, then saves it in place of any earlier one. */
  async save(asker: Asker, typed: string) {
    const program = this.program();
    // A terminal breaks it over two lines, and copying takes the break along.
    const token = typed.replace(/\s+/g, "");
    if (!LOOKS_RIGHT.test(token)) {
      const text = /^sk-ant-api/.test(token)
        ? "This is an API key. Add it for Anthropic under Your keys."
        : "This is not the token. It starts with sk-ant-oat, at the end of what the command prints.";
      throw new AppError(422, "not_a_token", text);
    }
    const ownerId = asker.userId;
    // The new token can be of another subscription.
    forgetLimits(program, ownerId);
    const putBack = holdRefusal(program, ownerId);
    const checked = await this.check(program, { ownerId, token }).catch((error) => {
      // It is not saved, so this says nothing about the one that may be.
      putBack();
      throw error;
    });
    const values = {
      sealedKey: seal(token, this.config.ENCRYPTION_KEY, [ownerId, PROGRAM]),
      lastFour: token.slice(-4),
      checkedAt: new Date(),
    };
    await this.database.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      await tx
        .insert(providerKeys)
        .values({ ownerId, provider: PROGRAM, ...values })
        .onConflictDoUpdate({ target: [providerKeys.ownerId, providerKeys.provider], set: values });
    });
    // An answer that still uses the earlier token may end after this.
    if (!checked.note) forgetRefusal(program, ownerId);
    return checked;
  }

  /** Asks Claude Code whether the saved token still works. */
  async test(ownerId: string) {
    const program = this.program();
    const own = await this.find(ownerId, program);
    if (!own) throw notFound("Token");
    const checked = await this.check(program, own);
    await this.database.db
      .update(providerKeys)
      .set({ checkedAt: new Date() })
      .where(whose(ownerId));
    return checked;
  }

  async remove(ownerId: string) {
    await this.database.db.delete(providerKeys).where(whose(ownerId));
    const program = findProgram(this.config, PROGRAM);
    if (!program) return;
    forgetRefusal(program, ownerId);
    forgetLimits(program, ownerId);
  }

  private program(): Program {
    const program = findProgram(this.config, PROGRAM);
    if (program) return program;
    throw new AppError(422, "no_programs", "This server does not run Claude Code.");
  }

  private async row(ownerId: string) {
    const [row] = await this.database.db.select().from(providerKeys).where(whose(ownerId));
    return row ?? null;
  }

  /**
   * Lets the program answer one short question with it, which uses a little of the subscription.
   * Nothing smaller tells: it calls every token a sign-in until it uses it.
   */
  private async check(program: Program, own: OwnToken): Promise<{ note?: string }> {
    if (this.checking.has(own.ownerId)) {
      throw new AppError(409, "busy", "Your token is being checked already. Wait a moment.");
    }
    this.checking.add(own.ownerId);
    const signal = AbortSignal.timeout(CHECK_MS);
    try {
      await runProgram(program, this.config, {
        own,
        instructions: "Answer with one word.",
        prompt: "Say ready.",
        signal,
        say: () => {},
      });
      return {};
    } catch (error) {
      if (signal.aborted) {
        throw new AppError(503, "too_slow", `${program.name} took too long to answer. Try again.`);
      }
      // Then the token is good: only its owner has a limit.
      if (error instanceof AppError && error.code === "subscription_limit") {
        return { note: error.message };
      }
      throw error;
    } finally {
      this.checking.delete(own.ownerId);
    }
  }
}

const whose = (ownerId: string) =>
  and(eq(providerKeys.ownerId, ownerId), eq(providerKeys.provider, PROGRAM));
