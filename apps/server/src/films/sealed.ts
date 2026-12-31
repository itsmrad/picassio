import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { GUARD, GUARD_POLICY, tamed } from "./guard.ts";
import { filesOf, type Made } from "./index-page.ts";
import { NoPlace } from "./line.ts";
import { filmLibrary } from "./locked.ts";

/** Long enough to load a shot and look at it for a while. A page that is loaded needs it no more. */
const LIVES_MS = 10 * 60_000;
const MOST = 500;
const TYPES = { js: "text/javascript", css: "text/css" };

/**
 * Shots that play in the browser before they are filmed. A model wrote their pages, so they must reach
 * nothing: not the app's page or its cookies, not our API, and not the internet. The player gives them a
 * frame without an origin, and the rules sent here say the same, also when somebody opens one in a tab.
 *
 * What such a frame asks for carries no cookie, so its address is the right to read it: made for one shot
 * and one person who may see it, impossible to guess, and soon over.
 * shortcut: they live in the memory of this process, until films are made where several serve the page.
 */
export class SealedFilms {
  private readonly shots = new Map<string, { made: Made; until: number }>();
  private readonly services: Pick<Services, "config" | "log">;
  private library: Promise<Record<string, string>> | undefined;

  constructor(services: Pick<Services, "config" | "log">) {
    this.services = services;
  }

  /** The address of a page. Only of one that was looked at in the locked container, where it came to an end. */
  async open(made: Made): Promise<string> {
    // Here, so that whoever asks hears why it cannot be played.
    await this.files().catch((error) => {
      if (!(error instanceof NoPlace)) throw error;
      throw new AppError(
        503,
        "busy",
        "This computer is busy with other films. Try again in a minute.",
      );
    });
    const now = Date.now();
    for (const [token, { until }] of this.shots)
      if (until < now || this.shots.size >= MOST) this.shots.delete(token);
    const token = randomBytes(24).toString("base64url");
    this.shots.set(token, { made, until: now + LIVES_MS });
    return `/film-files/${token}/index.html`;
  }

  /** From the image that films, so that the draft and the film are drawn by the same code. */
  private files() {
    this.library ??= filmLibrary(this.services);
    this.library.catch(() => {
      this.library = undefined;
    });
    return this.library;
  }

  routes() {
    const { origin } = new URL(this.services.config.APP_URL);
    return new Hono()
      .use("/:token/*", async (c, next) => {
        await next();
        const here = `${origin}/film-files/${c.req.param("token")}/`;
        const rules = {
          "content-security-policy": [
            "sandbox allow-scripts",
            "default-src 'none'",
            `script-src 'unsafe-inline' 'unsafe-eval' ${here}`,
            `style-src 'unsafe-inline' ${here}`,
            "img-src data: blob:",
            "media-src data: blob:",
            "font-src data:",
            "connect-src 'none'",
            "frame-src 'none'",
            "form-action 'none'",
            "base-uri 'none'",
            `frame-ancestors ${origin}`,
            ...GUARD_POLICY,
          ].join("; "),
          // The frame has no origin, so to the browser even its own files come from elsewhere.
          "cross-origin-resource-policy": "cross-origin",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
          "x-dns-prefetch-control": "off",
          "cache-control": "no-store",
        };
        for (const [name, value] of Object.entries(rules)) c.header(name, value);
      })
      .get("/:token/index.html", async (c) => {
        const shot = this.shotOf(c.req.param("token"));
        if (!shot) return c.text("This page is over.", 404);
        return c.html(pageOf(shot, (await this.files())["fonts.css"]!));
      })
      .get("/:token/lib/:name", async (c) => {
        const name = c.req.param("name");
        const files: Record<string, string> = this.shotOf(c.req.param("token"))
          ? await this.files()
          : {};
        if (!Object.hasOwn(files, name)) return c.text("This file is not there.", 404);
        const type = TYPES[name.split(".").at(-1) as keyof typeof TYPES];
        return c.body(files[name]!, 200, { "content-type": `${type}; charset=utf-8` });
      });
  }

  private shotOf(token: string) {
    const shot = this.shots.get(token);
    return shot && shot.until > Date.now() ? shot.made : undefined;
  }
}

/** The page that is filmed, with the shot in it and not beside it, because it may load nothing. */
function pageOf(made: Made, fonts: string) {
  const files = filesOf({ ...made, shared: tamed(made.shared), page: tamed(made.page) });
  const shot = files["compositions/shot.html"]!.replace(/^<template>|<\/template>$/g, "");
  const first = `<script>${GUARD}</script><style>${fonts}</style><script src="lib/runtime.js"></script>`;
  return files["index.html"]!.replace(/<div id="shot"[^>]*><\/div>/, () => shot).replace(
    "<style>",
    () => `${first}<style>`,
  );
}
