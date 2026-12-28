import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type Asker, lockAsker } from "../access/asker.ts";
import type { Database } from "../db/client.ts";
import { type CustomModel, providerKeys } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import { callModal } from "../generate/modal.ts";
import { checkPublicUrl, publicFetch } from "../public-fetch.ts";
import { callProvider, cutShort, ProviderError } from "./http.ts";
import { type KeyProviderId, PROVIDER_IDS, PROVIDERS, type ProviderId } from "./providers.ts";
import { open, seal } from "./seal.ts";

type Row = typeof providerKeys.$inferSelect;

export interface FoundKey {
  key: string;
  paidBy: "user" | "platform";
  baseUrl?: string;
  models?: CustomModel[];
}
export interface KeyInput {
  key: string;
  baseUrl?: string;
  models?: CustomModel[];
}

/** Somebody who pays for a better plan waits this long until it is used. */
const PLAN_LASTS_MS = 5 * 60_000;

/** The keys people saved. A key goes in here and comes out only on its way to its provider. */
export class ProviderKeys {
  private readonly database: Database;
  private readonly config: Config;

  constructor(database: Database, config: Config) {
    this.database = database;
    this.config = config;
  }

  /** The user's own key if they saved one, else this server's. */
  async find(ownerId: string, provider: ProviderId): Promise<FoundKey | null> {
    const row = await this.row(ownerId, provider);
    if (row) {
      return {
        key: this.unseal(row),
        paidBy: "user",
        ...(row.baseUrl && { baseUrl: row.baseUrl }),
        ...(row.models && { models: row.models }),
      };
    }
    const { envKey } = PROVIDERS[provider];
    const key = envKey && this.config[envKey];
    return key ? { key: String(key), paidBy: "platform" } : null;
  }

  /** Whether there is a key, without opening it: a broken one is reported when it is used. */
  async has(ownerId: string, provider: ProviderId): Promise<boolean> {
    return !!(await this.row(ownerId, provider)) || this.shared(provider);
  }

  /**
   * Whether the ElevenLabs account may make music, which its free plan does not. Yes when it does not
   * say: then the order itself is refused.
   */
  async maySing(ownerId: string): Promise<boolean> {
    // One that cannot be opened is reported when it is used.
    const { key } = (await this.find(ownerId, "elevenlabs").catch(() => null)) ?? {};
    if (!key) return true;
    const mark = createHash("sha256").update(key).digest("hex");
    const known = this.singers.get(mark);
    if (known && Date.now() < known.until) return known.may;
    const url = "https://api.elevenlabs.io/v1/user/subscription";
    const may = await callProvider("elevenlabs", url, {
      ...{ key, headers: { "xi-api-key": key }, timeoutMs: 5000 },
    })
      .then(async (response) => ((await response.json()) as { tier?: string }).tier !== "free")
      .catch(() => true);
    if (this.singers.size > 1000) this.singers.clear();
    this.singers.set(mark, { may, until: Date.now() + PLAN_LASTS_MS });
    return may;
  }
  private readonly singers = new Map<string, { may: boolean; until: number }>();

  /** This server has a key that anyone may use, up to its limit. */
  shared(provider: ProviderId): boolean {
    const { envKey } = PROVIDERS[provider];
    return !!(envKey && this.config[envKey]);
  }

  /** Every provider, and what this person has set up. */
  async list(ownerId: string) {
    const rows = await this.database.db
      .select()
      .from(providerKeys)
      .where(eq(providerKeys.ownerId, ownerId));
    return PROVIDER_IDS.map((id) => {
      const { label, makes, keyUrl } = PROVIDERS[id];
      const row = rows.find((r) => r.provider === id);
      return {
        id,
        label,
        makes: [...makes] as string[],
        keyUrl,
        saved: row ? view(row) : null,
        shared: this.shared(id),
      };
    });
  }

  /** Checks a key with its provider, then saves it in place of any earlier one. */
  async save(asker: Asker, provider: KeyProviderId, given: KeyInput) {
    const ownerId = asker.userId;
    const input = { ...given, baseUrl: given.baseUrl?.replace(/\/+$/, "") };
    if (provider === "custom") {
      if (!input.baseUrl || !input.models?.length) {
        throw new AppError(422, "incomplete", "Add the address and at least one model name.");
      }
      if (!this.config.ALLOW_LOCAL_MODELS) checkPublicUrl(input.baseUrl);
    }
    const { key } = input;
    const custom = provider === "custom";
    const checked = await this.check(provider, input);
    const values = {
      sealedKey: seal(key, this.config.ENCRYPTION_KEY, [ownerId, provider]),
      // Four characters of a short key would give too much of it away.
      lastFour: key.length >= 16 ? key.slice(-4) : "",
      baseUrl: custom ? input.baseUrl! : null,
      models: custom ? input.models! : null,
      checkedAt: new Date(),
    };
    const [row] = await this.database.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      return tx
        .insert(providerKeys)
        .values({ ownerId, provider, ...values })
        .onConflictDoUpdate({ target: [providerKeys.ownerId, providerKeys.provider], set: values })
        .returning();
    });
    return { ...view(row!), ...checked };
  }

  /** Asks the provider whether the saved key still works. */
  async test(ownerId: string, provider: KeyProviderId) {
    const row = await this.row(ownerId, provider);
    if (!row) throw notFound("Key");
    const checked = await this.check(provider, {
      key: this.unseal(row),
      baseUrl: row.baseUrl ?? undefined,
      models: row.models ?? undefined,
    });
    await this.database.db
      .update(providerKeys)
      .set({ checkedAt: new Date() })
      .where(whose(ownerId, provider));
    return checked;
  }

  async remove(ownerId: string, provider: ProviderId) {
    await this.database.db.delete(providerKeys).where(whose(ownerId, provider));
  }

  /** `fetch` for a service at an address the user typed. A redirect would pass the prompt on. */
  get customFetch(): typeof fetch {
    const get = this.config.ALLOW_LOCAL_MODELS ? fetch : publicFetch;
    return async (input, init) => {
      const response = await get(input, { ...init, redirect: "error" });
      return cutShort(response, response.ok ? 50e6 : undefined);
    };
  }

  private async row(ownerId: string, provider: ProviderId): Promise<Row | undefined> {
    const [row] = await this.database.db
      .select()
      .from(providerKeys)
      .where(whose(ownerId, provider));
    return row;
  }

  private unseal(row: Row): string {
    try {
      return open(row.sealedKey, this.config.ENCRYPTION_KEY, [row.ownerId, row.provider]);
    } catch {
      throw new AppError(
        422,
        "unreadable_key",
        `Your saved key for ${PROVIDERS[row.provider as ProviderId].label} can no longer be read. Add it again in Settings.`,
      );
    }
  }

  /** Makes the cheapest call that needs a valid key. None of these cost anything. */
  private async check(
    provider: KeyProviderId,
    { key, baseUrl, models }: KeyInput,
  ): Promise<Checked> {
    const bearer = { authorization: `Bearer ${key}` };
    const get = async (url: string, headers: Record<string, string>) =>
      (await callProvider(provider, url, { headers, timeoutMs: 15_000 })).json();
    switch (provider) {
      case "anthropic":
        await get("https://api.anthropic.com/v1/models", {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        });
        return {};
      case "openai":
        await get("https://api.openai.com/v1/models", bearer);
        return {};
      case "google":
        await get("https://generativelanguage.googleapis.com/v1beta/models", {
          "x-goog-api-key": key,
        });
        return {};
      case "openrouter":
        // Their list of models is public, so it would accept any key.
        await get("https://openrouter.ai/api/v1/key", bearer);
        return {};
      case "fal":
        await get("https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai/flux/schnell", {
          authorization: `Key ${key}`,
        });
        return {};
      case "modal":
        await callModal(key, "/");
        return {};
      case "elevenlabs":
        return checkElevenlabs(() =>
          get("https://api.elevenlabs.io/v1/user/subscription", { "xi-api-key": key }),
        );
      case "sarvam":
        return checkSarvam(key);
      case "pexels":
        await get("https://api.pexels.com/v1/curated?per_page=1", { authorization: key });
        return {};
      case "pixabay": {
        const url = `https://pixabay.com/api/?per_page=3&key=${encodeURIComponent(key)}`;
        await callProvider(provider, url, { key, timeoutMs: 15_000 });
        return {};
      }
      case "custom": {
        const response = await callProvider(provider, `${baseUrl}/models`, {
          headers: bearer,
          timeoutMs: 15_000,
          fetch: this.customFetch,
        });
        const { data } = await readList(response);
        const offered = data?.map((model) => model.id) ?? [];
        const missing = models?.filter(({ name }) => !offered.includes(name)) ?? [];
        return {
          models: data ? offered.slice(0, 200) : undefined,
          // Only a hint: some services answer to more names than they list.
          ...(offered.length &&
            missing.length && {
              note: `This service does not list ${missing.map((m) => m.name).join(", ")}. Check the spelling.`,
            }),
        };
      }
    }
  }
}

const ModelList = z.object({ data: z.array(z.object({ id: z.string() })).nullish() });

/** The list of models of somebody's own service, which can send anything. */
async function readList(response: Response) {
  try {
    return ModelList.parse(await cutShort(response).json());
  } catch {
    throw new AppError(422, "no_list", "This address did not answer with a list of models.");
  }
}

interface Checked {
  /** Something about the account that is good to know. */
  note?: string;
  /** Model names that a service of the user's own offers. */
  models?: string[];
}

async function checkElevenlabs(ask: () => Promise<unknown>): Promise<Checked> {
  try {
    const plan = (await ask()) as {
      tier: string;
      character_count: number;
      character_limit: number;
    };
    const left = Math.max(0, plan.character_limit - plan.character_count).toLocaleString("en");
    const music = plan.tier === "free" ? " Music needs a paid plan." : "";
    return { note: `${left} characters left this month.${music}` };
  } catch (error) {
    // A key may be limited to making things, and then it cannot read the account.
    if (error instanceof ProviderError && error.reason === "plan") return {};
    throw error;
  }
}

/** Sarvam has nothing free to ask, so send a request without its file: only a good key gets as far as "file missing". */
async function checkSarvam(key: string): Promise<Checked> {
  try {
    await callProvider("sarvam", "https://api.sarvam.ai/speech-to-text", {
      method: "POST",
      headers: { "api-subscription-key": key },
      timeoutMs: 15_000,
    });
  } catch (error) {
    if (!(error instanceof ProviderError && error.reason === "invalid")) throw error;
  }
  return {};
}

const whose = (ownerId: string, provider: ProviderId) =>
  and(eq(providerKeys.ownerId, ownerId), eq(providerKeys.provider, provider));

/** All that anyone gets to see of a saved key. */
const view = ({ lastFour, baseUrl, models, checkedAt, updatedAt }: Row) => ({
  lastFour,
  baseUrl,
  models,
  checkedAt,
  updatedAt,
});
