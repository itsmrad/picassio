import { type Context, Hono } from "hono";
import { z } from "zod";
import { askedHere } from "../access/current.ts";
import { requireScope } from "../access/scope.ts";
import { Draft } from "../agent/draft.ts";
import { EditSession } from "../agent/session.ts";
import { BEFORE, clipsOf, findFilm, madeOf, place } from "../agent/tools/films.ts";
import { makesFilms } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import { hashOf } from "../films/index-page.ts";
import { needFilms } from "../films/locked.ts";
import { changedPage, PartsChange, partsOf } from "../films/parts.ts";
import type { SealedFilms } from "../films/sealed.ts";
import { listFilms, noteShots, saveFilm, startTake, type Take } from "../films/store.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

type Found = NonNullable<Awaited<ReturnType<typeof findFilm>>>;
const SHOT = "/:id/films/:filmId/shots/:shotId";

/** To see the shots of a film before they are filmed, and to change one without the chat. */
export const filmRoutes = (services: Services, sealed: SealedFilms) => {
  /** The project as this person has it. Nothing is ever saved through it: what it edits, it only proposes. */
  const open = (c: Context<AppEnv>, projectId: string) =>
    EditSession.open(services, {
      ...{ ownerId: c.get("userId"), projectId, groupId: crypto.randomUUID(), propose: true },
    });

  /** One shot as it is now, with all that decides how it looks. */
  async function shotAt(c: Context<AppEnv>) {
    const { id, filmId, shotId } = c.req.param() as Record<string, string>;
    if (!makesFilms(services.config) || !askedHere()) throw notFound("Film");
    const session = await open(c, id!);
    const named = (await listFilms(services, session.options)).find((film) => film.id === filmId);
    const found = named && (await findFilm(session, named.name));
    const shot = found?.film.shots.find((one) => one.id === shotId);
    if (!found || !shot) throw notFound("Shot");
    const made = madeOf(session, found.film, shot);
    return { ...found, session, shot, made, hash: hashOf(made) };
  }

  const mustBeSeen = ({ shot, hash }: { shot: { seen?: string }; hash: string }) => {
    if (shot.seen === hash) return;
    const text = "This shot was not looked at yet. Ask in the chat to look at it and film it.";
    throw new AppError(409, "not_seen", text);
  };

  return new Hono<AppEnv>()
    .get("/:id/films", requireScope("read", { param: "id" }), async (c) => {
      if (!makesFilms(services.config) || !askedHere()) {
        await services.projects.get(c.req.param("id"), c.get("userId"));
        return c.json([]);
      }
      const session = await open(c, c.req.param("id"));
      const films = await listFilms(services, session.options);
      const all = await Promise.all(films.map(({ name }) => findFilm(session, name)));
      return c.json(all.flatMap((found) => (found ? [shownFilm(session, found)] : [])));
    })
    .post(`${SHOT}/play`, requireScope("read", { param: "id" }), async (c) => {
      const at = await shotAt(c);
      mustBeSeen(at);
      return c.json({ url: await sealed.open(at.made) });
    })
    .post(
      `${SHOT}/change`,
      requireScope("edit", { param: "id" }),
      valid(
        "json",
        PartsChange.extend({ hash: z.string().max(64).describe("Of the shot that was seen.") }),
      ),
      async (c) => {
        const { hash: seen, ...change } = c.req.valid("json");
        const { session, film, shot, hash, ...rest } = await shotAt(c);
        if (hash !== seen) {
          const text = "This shot was just changed elsewhere. Look at it, then change it again.";
          throw new AppError(409, "changed_meanwhile", text);
        }
        mustBeSeen({ shot, hash });
        const page = changedPage(shot.page, change);
        const now = hashOf({ ...rest.made, page });
        // Only words and colours differ, so the page still comes to an end, and the person sees it.
        const next = { ...shot, page, seen: now };
        const shots = film.shots.map((one) => (one === shot ? next : one));
        await saveFilm(services, session.options, { ...film, shots });
        return c.json({ hash: now });
      },
    )
    .post(`${SHOT}/film`, requireScope("edit", { param: "id" }), async (c) => {
      const { session, film, takes, shot, made, hash } = await shotAt(c);
      mustBeSeen({ shot, hash });
      await services.projects.get(film.projectId, c.get("userId"), "edit");
      const known = takes.findLast(
        (take) => take.shotId === shot.id && take.hash === hash && isThere(session, take),
      );
      if (!known) await needFilms(services);
      const { assetId } =
        known ?? (await startTake(services, session.options, film, shot.id, made));
      return c.json({ assetId }, 202);
    })
    .post(
      `${SHOT}/place`,
      requireScope("edit", { param: "id" }),
      valid(
        "json",
        z.object({
          assetId: z.string().max(64).describe("The version, from takes."),
          back: z.boolean().default(false).describe("Also gives up changes that are not filmed."),
        }),
      ),
      async (c) => {
        const { assetId, back } = c.req.valid("json");
        const { session, film, takes, shot, hash } = await shotAt(c);
        const take = takes.find((one) => one.assetId === assetId && one.shotId === shot.id);
        const file = session.library.find((asset) => asset.id === assetId);
        if (!take || !file) throw notFound("Version");
        if (file.status !== "ready") {
          throw new AppError(409, "not_ready", "This version is still being filmed.");
        }
        const draft = new Draft(session.doc);
        const isShown = clipsOf(session.doc, [take], shot.id).length > 0;
        const names = film.shots.map(({ id }) => id);
        if (!isShown) place(session, draft, names, takes, take);
        // From now on the shot is what the timeline shows. Changes made while it was filmed stay.
        if (back || take.hash === hash)
          await noteShots(services, session.options, film, [{ ...shot, placed: hash }]);
        return c.json({ ops: draft.ops });
      },
    );
};

const isThere = (session: EditSession, { assetId }: Take) => {
  const file = session.library.find((asset) => asset.id === assetId);
  return !!file && !file.deletedAt && file.status !== "failed";
};

/** What the page needs to show a film. The pages of its shots stay here. */
function shownFilm(session: EditSession, { film, takes }: Found) {
  const { id, name, shape } = film;
  const shots = film.shots.map((shot) => {
    const known = takes.filter((take) => take.shotId === shot.id && isThere(session, take));
    const { made, problem } = tried(() => madeOf(session, film, shot));
    const hash = made && hashOf(made);
    const shown = clipsOf(session.doc, known, shot.id).map(({ clip }) => clip.assetId);
    return {
      ...{ id: shot.id, line: shot.line ?? "", voice: shot.voice ?? null },
      /** When it is spoken, counted from the start of the shot. */
      voiceAtMs: BEFORE * 1000,
      durationMs: made ? Math.round(made.duration * 1000) : null,
      hash: hash ?? null,
      /** Why it cannot be played or filmed as it is. */
      problem: problem ?? null,
      canPlay: !!hash && shot.seen === hash,
      /** It is new, or was changed, and that is not on the timeline. */
      isDraft: !hash || shot.placed !== hash,
      ...partsOf(shot.page),
      /** The newest first. One with other figures would not fit the rest of the film. */
      takes: known
        .filter((take) => take.made.shared === film.shared && take.made.shape === shape)
        .map(({ assetId, hash: filmed, createdAt }) => ({
          ...{ assetId, createdAt, isNow: filmed === hash },
          isOnTimeline: shown.includes(assetId),
        }))
        .reverse(),
    };
  });
  return { id, name, shape, shots };
}

function tried<T>(work: () => T): { made?: T; problem?: string } {
  try {
    return { made: work() };
  } catch (error) {
    if (error instanceof AppError) return { problem: error.message };
    throw error;
  }
}
