import { type Context, Hono } from "hono";
import { z } from "zod";
import { askedHere } from "../access/current.ts";
import type { Right } from "../access/project.ts";
import { requireScope } from "../access/scope.ts";
import { Draft } from "../agent/draft.ts";
import { EditSession } from "../agent/session.ts";
import { BEFORE, place, shownOf } from "../agent/tools/film-place.ts";
import { asShown, kept, madeOf } from "../agent/tools/films.ts";
import type { FilmShot } from "../db/schema.ts";
import { makesFilms } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import { hashOf } from "../films/index-page.ts";
import { needFilms } from "../films/locked.ts";
import { changedPage, PartsChange, partsOf } from "../films/parts.ts";
import type { SealedFilms } from "../films/sealed.ts";
import {
  changeFilm,
  type Film,
  fittingTakes,
  listFilms,
  madeFor,
  startTake,
  type Take,
  takesOf,
} from "../films/store.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const SHOT = "/:id/films/:filmId/shots/:shotId";

/** To see the shots of a film before they are filmed, and to change one without the chat. */
export const filmRoutes = (services: Services, sealed: SealedFilms) => {
  const { db } = services.database;
  /** The project as this person has it. Nothing is ever saved through it: what it edits, it only proposes. */
  const open = (c: Context<AppEnv>, projectId: string) =>
    EditSession.open(services, {
      ...{ ownerId: c.get("userId"), projectId, groupId: crypto.randomUUID(), propose: true },
    });

  /** One shot as it is now, with all that decides how it looks. */
  async function shotAt(c: Context<AppEnv>, right: Right) {
    const { id, filmId, shotId } = c.req.param() as Record<string, string>;
    await services.projects.get(id!, c.get("userId"), right);
    if (!makesFilms(services.config) || !askedHere()) throw notFound("Film");
    const session = await open(c, id!);
    const saved = (await listFilms(services, session.options)).find(({ id }) => id === filmId);
    const film = saved && kept(await asShown(session, saved, db));
    const shot = film?.shots.find((one) => one.id === shotId);
    if (!film || !shot) throw notFound("Shot");
    const made = madeOf(session, film, shot);
    return { session, film, shot, made, hash: hashOf(made), takes: await takesOf(db, film) };
  }

  /** Changes a shot as it is at this moment, while the chat and other people cannot. */
  const changeShot = (
    { session, film, shot }: Pick<Awaited<ReturnType<typeof shotAt>>, "session" | "film" | "shot">,
    change: (shot: FilmShot, film: Film) => Partial<FilmShot>,
  ) =>
    changeFilm(services, session.options, film.name, async (saved, tx) => {
      const now = await asShown(session, saved, tx);
      const shots = now.shots.map((one) =>
        one.id === shot.id ? { ...one, ...change(one, now) } : one,
      );
      return { shared: now.shared, shots };
    });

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
      const shown = films.map(async (saved) => {
        const film = kept(await asShown(session, saved, db));
        const [takes, fitting] = await Promise.all([takesOf(db, film), fittingTakes(db, film)]);
        return shownFilm(session, film, takes, fitting);
      });
      return c.json(await Promise.all(shown));
    })
    .post(`${SHOT}/play`, requireScope("read", { param: "id" }), async (c) => {
      const at = await shotAt(c, "read");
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
        const at = await shotAt(c, "edit");
        let now = "";
        await changeShot(at, (shot, film) => {
          const made = madeOf(at.session, film, shot);
          const hash = hashOf(made);
          if (hash !== seen) {
            const text = "This shot was just changed elsewhere. Look at it, then change it again.";
            throw new AppError(409, "changed_meanwhile", text);
          }
          mustBeSeen({ shot, hash });
          const page = changedPage(shot.page, change);
          now = hashOf({ ...made, page });
          // Only words and colours differ, so the page still comes to an end, and the person sees it.
          return { page, seen: now, placed: undefined };
        });
        return c.json({ hash: now });
      },
    )
    .post(`${SHOT}/film`, requireScope("edit", { param: "id" }), async (c) => {
      const { session, film, takes, shot, made, hash } = await shotAt(c, "edit");
      mustBeSeen({ shot, hash });
      const isFilmed = takes.some(
        (take) => take.shotId === shot.id && take.hash === hash && isThere(session, take),
      );
      if (!isFilmed) await needFilms(services);
      const what = { shotId: shot.id, made };
      const { assetId } = await startTake(services, session.options, film, what);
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
        const at = await shotAt(c, "edit");
        const { session, film, takes, shot, hash } = at;
        const take = takes.find((one) => one.assetId === assetId && one.shotId === shot.id);
        const file = session.library.find((asset) => asset.id === assetId);
        const made = take && (await madeFor(db, assetId));
        if (!made || !file) throw notFound("Version");
        if (file.status !== "ready") {
          throw new AppError(409, "not_ready", "This version is still being filmed.");
        }
        const draft = new Draft(session.doc);
        const shown = shownOf(session.doc, takes, shot.id);
        if (!shown.length || shown.some(({ clip }) => clip.assetId !== assetId)) {
          place(draft, {
            ...{ takes, names: film.shots.map(({ id }) => id), shotId: shot.id, file, made },
            voice: session.library.find(({ id }) => id === made.voice),
            before: shown[0] && (await madeFor(db, shown[0].take.assetId)),
          });
        }
        // From now on the shot is what the timeline shows. Changes made while it was filmed stay.
        if (back || take.hash === hash) await changeShot(at, () => ({ placed: hash }));
        return c.json({ ops: draft.ops });
      },
    );
};

const isThere = (session: EditSession, { assetId }: Take) => {
  const file = session.library.find((asset) => asset.id === assetId);
  return !!file && !file.deletedAt && file.status !== "failed";
};

/** What the page needs to show a film. The pages of its shots stay here. */
function shownFilm(session: EditSession, film: Film, takes: Take[], fitting: Set<string>) {
  const { id, name, shape } = film;
  const shots = film.shots.map((shot) => {
    const known = takes.filter((take) => take.shotId === shot.id && isThere(session, take));
    const { made, problem } = tried(() => madeOf(session, film, shot));
    const hash = made && hashOf(made);
    const shown = shownOf(session.doc, known, shot.id).map(({ take }) => take);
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
      isDraft: !hash || (shot.placed !== hash && !shown.some((take) => take.hash === hash)),
      ...partsOf(shot.page),
      /** The newest first. One with other figures would not fit the rest of the film. */
      takes: known
        .filter(({ assetId }) => fitting.has(assetId))
        .map(({ assetId, hash: filmed, createdAt }) => ({
          ...{ assetId, createdAt, isNow: filmed === hash },
          isOnTimeline: shown.some((take) => take.assetId === assetId),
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
