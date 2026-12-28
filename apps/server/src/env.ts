import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { missingFiles } from "./generate/on-server.ts";

// The program that runs our models sends usage data to its maker, unless this is set before it is
// loaded. Threads and child processes inherit it from here.
process.env.ORT_DISABLE_TELEMETRY = "1";

/** What `scripts/install-ffmpeg` installed, or else whatever this system has. */
export const installed = (program: string) => {
  const path = join(homedir(), ".cache/picassio/bin", program);
  return existsSync(path) ? path : program;
};

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(8787),
  /** Public address of the app. Used for auth callbacks and links. */
  APP_URL: z.url().default("http://localhost:5173"),
  /**
   * Addresses or ranges of the proxies in front of this server, with commas between them. Only
   * they are believed when they say who is calling. Empty: the caller is whoever connects.
   */
  TRUSTED_PROXY: z.string().default(""),
  /** Which parts this process runs. Split them when renders should not share a machine with the API. */
  ROLE: z.enum(["all", "web", "worker"]).default("all"),
  /** Empty: an embedded Postgres in DATA_DIR, for one process only. */
  DATABASE_URL: z.string().optional(),
  /** Direct connection. Neon's pooled address cannot run LISTEN. Defaults to DATABASE_URL. */
  DATABASE_URL_UNPOOLED: z.string().optional(),
  DATA_DIR: z.string().default("./data"),
  /** Free English transcripts for people without a key. Needs about 1.5 GB of memory while it runs. */
  LOCAL_SPEECH: z.stringbool().default(true),
  /** The folder that `scripts/install-pictures` filled. Empty: this server makes no free pictures. */
  LOCAL_PICTURES: z.string().optional(),
  LOCAL_PICTURES_THREADS: z.coerce
    .number()
    .int()
    .min(1)
    .default(Math.ceil(availableParallelism() / 2)),
  /** Memory for one picture. Reading the model needs more that is free for others, about 5 GB. */
  LOCAL_PICTURES_MEMORY_GB: z.coerce.number().min(1).default(8),
  /** Free pictures that one person may make in 24 hours. */
  LOCAL_PICTURES_A_DAY: z.coerce.number().int().min(1).default(20),
  /** Free English voices for everybody. Need about 1 GB of memory while they speak. */
  LOCAL_VOICES: z.stringbool().default(true),
  /** Free voices, one for each line, that one person may make in 24 hours. */
  LOCAL_VOICES_A_DAY: z.coerce.number().int().min(1).default(500),
  /** The Chromium that films scenes. Empty: the one that Playwright installed, if there is one. */
  SCENES_CHROMIUM: z.string().optional(),
  /** Off only on a developer's own machine, where Chromium may not lock itself in. */
  SCENES_SANDBOX: z.stringbool().default(true),
  /** How many browsers film one scene at the same time. Each uses about two cores. */
  SCENES_BROWSERS: z.coerce
    .number()
    .int()
    .min(1)
    .default(Math.max(1, Math.min(4, Math.floor(availableParallelism() / 4)))),
  /** Memory for each of them. */
  SCENES_MEMORY_GB: z.coerce.number().min(0.5).default(1.5),
  /** Minutes that this server films for one person in 24 hours. */
  SCENES_MINUTES_A_DAY: z.coerce.number().int().min(1).default(120),
  /** Empty: files are kept in DATA_DIR. Otherwise AWS_* must point at an S3-compatible service. */
  S3_BUCKET: z.string().optional(),
  /** Neon Realtime. Without it, the editor hears about jobs only through /api/events. */
  NEON_REALTIME_URL: z.string().optional(),
  NEON_REALTIME_SECRET: z.string().optional(),
  /** Address of the public video page. Empty: this server shows it under /s. */
  SHARE_URL: z.string().optional(),
  AUTH_SECRET: z.string().min(32).optional(),
  /** 32 bytes, base64. Encrypts the API keys users save. */
  ENCRYPTION_KEY: z
    .string()
    .refine((key) => Buffer.from(key, "base64").length === 32, "must be 32 bytes, base64")
    .optional(),
  /** Used when a user has not saved a key of their own. */
  ANTHROPIC_API_KEY: z.string().optional(),
  FAL_KEY: z.string().optional(),
  /** The address of deploy/modal/video.py with its token: https://wk-…:ws-…@name--picassio-video.modal.run */
  MODAL_KEY: z.string().optional(),
  ELEVENLABS_API_KEY: z.string().optional(),
  SARVAM_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  /** Free stock photos and clips. */
  PEXELS_API_KEY: z.string().optional(),
  PIXABAY_API_KEY: z.string().optional(),
  /** Openverse answers only a few searches a day without these. They are free. */
  OPENVERSE_CLIENT_ID: z.string().optional(),
  OPENVERSE_CLIENT_SECRET: z.string().optional(),
  /** Lets users connect models on this machine or network. Only for a server you use alone. */
  ALLOW_LOCAL_MODELS: z.stringbool().default(false),
  /** Most this server's own keys may ever spend, per provider. Users' own keys are not limited. */
  PLATFORM_LIMIT_USD: z.coerce.number().min(0).default(5),
  /** Mail server, such as smtps://user:password@mail.example.com. Empty: this server sends no email. */
  SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
  /** Who email comes from, such as Picassio <hello@example.com>. */
  MAIL_FROM: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  FFMPEG_PATH: z.string().default(installed("ffmpeg")),
  FFPROBE_PATH: z.string().default(installed("ffprobe")),
  /** Which graphics chips may encode large and high-quality MP4 exports. `all` adds the untested ones. */
  HARDWARE_ENCODING: z.enum(["proven", "all", "off"]).default("proven"),
  /** Fetches videos from pasted links. Use its Python build, not the larger ready-made programs. */
  YTDLP_PATH: z.string().default("yt-dlp"),
  /** Cookies of a signed-in account, for when YouTube or Instagram refuse this server. */
  IMPORT_COOKIES_FILE: z.string().optional(),
  /** Models that run on this machine. Downloaded when first needed. */
  MODELS_DIR: z.string().default(join(homedir(), ".cache/picassio/models")),
  /**
   * Lets the chat answer with Claude Code or Codex on this computer, signed in with your own
   * subscription. Only for a server on your own computer, where your provider's terms allow it.
   */
  LOCAL_AGENTS: z.stringbool().default(false),
  CLAUDE_PATH: z.string().default("claude"),
  CODEX_PATH: z.string().default("codex"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(3),
  MAX_UPLOAD_BYTES: z.coerce
    .number()
    .int()
    .default(4 * 1024 ** 3),
  /** Lets webhooks call addresses in your own network. Leave it off where strangers can sign up. */
  WEBHOOK_ALLOW_PRIVATE: z.stringbool().default(false),
  /** Media one person may keep. 0: no limit. */
  STORAGE_LIMIT_GB: z.coerce.number().min(0).default(100),
  LOG_LEVEL: z.string().default("info"),
});

export type Config = z.infer<typeof Env> & { AUTH_SECRET: string; ENCRYPTION_KEY: string };

/** Whether only this computer opens the app at this address. */
export const isAtHome = (address: string) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(new URL(address).hostname);

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  // An empty value in .env means "not set".
  const set = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ""));
  const env = Env.parse(set);
  env.DATA_DIR = resolve(env.DATA_DIR);
  env.MODELS_DIR = resolve(env.MODELS_DIR);
  if (env.ROLE !== "all" && !env.DATABASE_URL) {
    throw new Error(
      "ROLE=web and ROLE=worker need DATABASE_URL: embedded Postgres is for one process.",
    );
  }
  if (env.LOCAL_PICTURES) {
    env.LOCAL_PICTURES = resolve(env.LOCAL_PICTURES);
    // A web server on another machine only has to know that there are free pictures.
    const missing = env.ROLE === "web" ? [] : missingFiles(env.LOCAL_PICTURES);
    if (missing.length) {
      throw new Error(
        `LOCAL_PICTURES has no ${missing.join(", ")}. Run scripts/install-pictures, or leave the setting empty.`,
      );
    }
  }
  if (env.NODE_ENV === "production" && !env.SCENES_SANDBOX) {
    throw new Error(
      "SCENES_SANDBOX=false is only for a developer's own machine. Leave it empty, and let Chromium lock itself in: docs/self-hosting.md says how.",
    );
  }
  const home = isAtHome(env.APP_URL);
  if (env.LOCAL_AGENTS && (env.NODE_ENV === "production" || !home)) {
    throw new Error(
      "LOCAL_AGENTS uses your own subscription, so it works only on your own computer: without NODE_ENV=production, and with APP_URL on localhost.",
    );
  }
  if (env.NODE_ENV === "development" && !home && env.APP_URL.startsWith("https:")) {
    throw new Error(
      "Set NODE_ENV=production, because APP_URL is a public address. Without it, sign-in has no limit, and the log shows links that set a new password.",
    );
  }
  if (env.SMTP_URL && !env.MAIL_FROM) throw new Error("SMTP_URL needs MAIL_FROM.");
  if (env.AUTH_SECRET && env.ENCRYPTION_KEY) return env as Config;
  if (env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET and ENCRYPTION_KEY must be set in production.");
  }
  return { ...env, ...devSecrets(env.DATA_DIR), ...pick(env) };
}

const pick = (env: z.infer<typeof Env>) => ({
  ...(env.AUTH_SECRET && { AUTH_SECRET: env.AUTH_SECRET }),
  ...(env.ENCRYPTION_KEY && { ENCRYPTION_KEY: env.ENCRYPTION_KEY }),
});

/** Kept on disk so that sessions and saved keys survive a restart during development. */
function devSecrets(dataDir: string): { AUTH_SECRET: string; ENCRYPTION_KEY: string } {
  const file = resolve(dataDir, "dev-secrets.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const secrets = {
    AUTH_SECRET: randomBytes(32).toString("base64"),
    ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  };
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
  return secrets;
}
