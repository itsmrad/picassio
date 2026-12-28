/**
 * The new pages in the real app, with made-up answers instead of a server:
 * `npx vite --config e2e/sketch.config.ts` in apps/web, then open /?theme=light or dark.
 */
import type { ServerResponse } from "node:http";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { applyOps, emptyProject, Op } from "../../../packages/core/src/ops.ts";
import { ANIME_SCENE, BLOCKY_JOKE } from "../../server/src/style/recipe-examples.ts";
import type { First, Recreation } from "../src/recreate/recipe.ts";

const now = () => new Date().toISOString();
const made = (id: string, name: string, more: Partial<Recreation>): Recreation => ({
  id,
  name,
  status: "ready",
  progress: 1,
  message: null,
  error: null,
  recipe: null,
  mine: { about: "", sameStory: false, cast: {} },
  costs: { pictures: 0.24, shot: 0.65, all: [2.1, 3.4], minutes: 9 },
  projectId: null,
  updatedAt: now(),
  ...more,
});
const kept = new Map(
  [
    made("blocky", "Short from YouTube", { recipe: BLOCKY_JOKE }),
    made("anime", "Reel from Instagram", { recipe: ANIME_SCENE }),
    made("broken", "Private reel", {
      status: "failed",
      error: "This video is private. Download it and drop the file, or use another link.",
    }),
  ].map((r) => [r.id, r]),
);
const started = new Map<string, number>();

/** A drawn stand-in for the picture of a shot. */
function picture(id: string, shot: number) {
  const sky = id === "anime" ? ["#e8915b", "#5b3f7a"] : ["#8fd0f0", "#7cc06a"];
  const person = (x: number, y: number, s: number, body: string, legs: string) =>
    `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-14" y="-64" width="28" height="26" rx="4" fill="#f0c674"/><rect x="-22" y="-37" width="44" height="40" fill="${body}"/><rect x="-22" y="4" width="20" height="34" fill="${legs}"/><rect x="2" y="4" width="20" height="34" fill="${legs}"/><rect x="-8" y="-54" width="4" height="5"/><rect x="5" y="-54" width="4" height="5"/></g>`;
  const people =
    id === "anime"
      ? shot === 2 || shot === 3
        ? person(shot === 2 ? 90 : 130, 230, shot === 2 ? 1.8 : 0.7, "#555b66", "#23252b")
        : ""
      : [
          shot !== 4 &&
            person(
              shot === 2 ? 90 : 60,
              shot === 2 ? 260 : 220,
              shot === 2 ? 2.2 : 1,
              "#e07b28",
              "#2a5fb0",
            ),
          shot !== 2 &&
            person(
              shot === 4 ? 90 : 125,
              shot === 4 ? 260 : 235,
              shot === 4 ? 2.2 : 0.8,
              "#3d8f4b",
              "#3d8f4b",
            ),
        ]
          .filter(Boolean)
          .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 320" width="180" height="320"><rect width="180" height="210" fill="${sky[0]}"/><rect y="190" width="180" height="130" fill="${sky[1]}"/><rect x="${10 + shot * 9}" y="130" width="46" height="62" fill="#c9564a"/><rect x="${100 + shot * 6}" y="110" width="50" height="82" fill="#d9c9a3"/>${people}</svg>`;
}

/** The project, with its shots once they are made. */
function projectOf(projectId: string) {
  const doc = emptyProject({ width: 1080, height: 1920 });
  const from = projectId.split("_")[0]!;
  const { tasks } = runOf(projectId);
  if (tasks.some((t) => t.status !== "succeeded")) return doc;
  const size = { width: 1080, height: 1920, durationMs: null, hasAudio: false };
  const ops = kept
    .get(from)!
    .recipe!.shots.slice(0, tasks.length)
    .flatMap((shot) => {
      const assetId = `ast_${from}_${shot.id}`;
      const clip = {
        type: "image",
        id: `run_${projectId}_${shot.id}_picture`,
        name: shot.action,
        assetId,
        startMs: shot.startMs,
        durationMs: shot.endMs - shot.startMs,
      };
      return [
        { type: "asset.add", asset: { id: assetId, kind: "image", name: shot.id, ...size } },
        { type: "clip.add", trackId: "trk_main", clip },
      ];
    });
  return applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
}

/** A run whose pictures come first, then waits for a yes. */
function runOf(projectId: string) {
  const [id, first] = projectId.split("_") as [string, First];
  const recipe = kept.get(id)!.recipe!;
  const { costs } = kept.get(id)!;
  const seconds = (Date.now() - (started.get(projectId) ?? 0)) / 1000;
  const wanted = first === "shot" ? 1 : recipe.shots.length;
  const most = first === "all" ? costs.all[1] : costs[first];
  const tasks = recipe.shots.slice(0, wanted).map((shot, i) => {
    const part = Math.min(1, Math.max(0, seconds / 3 - i));
    return {
      key: `shot-${shot.id}`,
      kind: "scene",
      title: `Shot ${i + 1}`,
      needs: [],
      scenes: [shot.id],
      status: part === 1 ? "succeeded" : part > 0 ? "started" : "waiting",
      error: null,
      jobId: `job_${i}`,
      progress: part,
      message: part > 0 && part < 1 ? "Drawing the picture" : null,
      attempts: 1,
    };
  });
  const done = tasks.every((t) => t.status === "succeeded");
  return {
    id: `run_${projectId}`,
    projectId,
    status: !done ? "active" : first === "all" ? "succeeded" : "paused",
    message:
      !done || first === "all"
        ? null
        : `${first === "shot" ? "Your first shot is" : "Your pictures are"} ready. Look at the timeline, change what is off, then make the rest. It costs up to $${costs.all[1].toFixed(2)}.`,
    pausedBy: null,
    budgetUsd: most,
    spentUsd: (most * tasks.filter((t) => t.status === "succeeded").length) / tasks.length,
    tasks,
    input: {},
    createdAt: now(),
    updatedAt: now(),
    plan: {
      version: 1,
      title: "Blocky jokes",
      bible: { facts: [] },
      chapters: [{ title: "All", goal: "All" }],
      scenes: recipe.shots.map((s) => ({
        id: s.id,
        chapter: 0,
        headline: s.action,
        narration: "",
        show: s.action,
      })),
    },
  };
}

function answers(): Plugin {
  const json = (res: ServerResponse, body: unknown, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const missing = (res: ServerResponse) =>
    json(res, { error: { code: "not_found", message: "Not found." } }, 404);
  return {
    name: "made-up-answers",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const { pathname } = new URL(req.url!, "http://x");
        if (!pathname.startsWith("/api/")) return next();
        const [, , what, id = "", more, last] = pathname.split("/");
        let text = "";
        for await (const chunk of req) text += chunk;
        const body = text && req.headers["content-type"]?.includes("json") ? JSON.parse(text) : {};
        if (what === "auth")
          return json(res, { user: { id: "u1", email: "you@example.com" }, session: { id: "s1" } });
        if (what === "events") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          return void res.write("event: hello\ndata: {}\n\n");
        }
        if (what === "recreations") {
          if (!id && req.method === "GET") return json(res, [...kept.values()]);
          if (!id) {
            const it = made(`r${kept.size}`, "Short from YouTube", { status: "reading" });
            started.set(it.id, Date.now());
            kept.set(it.id, it);
            return json(res, { id: it.id });
          }
          const it = kept.get(id);
          if (!it) return missing(res);
          if (more === "shots") {
            res.writeHead(200, { "content-type": "image/svg+xml" });
            return void res.end(picture(id, Number(last!.slice(1))));
          }
          if (it.status === "reading") {
            it.progress = Math.min(1, (Date.now() - started.get(id)!) / 6000);
            it.message = ["Fetching the video", "Finding the shots", "Looking at the characters"][
              Math.min(2, Math.floor(it.progress * 3))
            ]!;
            if (it.progress === 1) Object.assign(it, { status: "ready", recipe: BLOCKY_JOKE });
          }
          if (req.method === "PATCH") Object.assign(it, body, { updatedAt: now() });
          if (more === "make") {
            it.projectId = `${id}_${body.first}`;
            started.set(it.projectId, Date.now());
            return json(res, { projectId: it.projectId });
          }
          return json(res, it);
        }
        if (what === "projects" && !id)
          return json(res, [
            {
              id: "blocky_all",
              name: "Blocky jokes",
              canvas: { width: 1080, height: 1920, background: "#000000" },
              coverAssetId: null,
              durationMs: 14_000,
              updatedAt: now(),
            },
          ]);
        if (what === "projects" && !more)
          return json(res, {
            id,
            name: "Blocky jokes",
            version: 1,
            doc: projectOf(id),
            createdAt: now(),
            updatedAt: now(),
          });
        if (what === "runs" && !id) {
          const project = new URL(req.url!, "http://x").searchParams.get("projectId")!;
          return json(res, started.has(project) ? [runOf(project)] : []);
        }
        if (what === "runs") return json(res, runOf(id.replace("run_", "")));
        if (what === "assets" && more === "files") {
          const [, from, shot] = id.split("_");
          res.writeHead(200, { "content-type": "image/svg+xml" });
          return void res.end(picture(from!, Number(shot!.slice(1))));
        }
        if (what === "chats" && id === "models") return json(res, { models: [], default: null });
        if (
          more === "exports" ||
          more === "comments" ||
          what === "chats" ||
          what === "assets" ||
          more === "jobs" ||
          more === "history" ||
          what === "styles"
        )
          return json(res, []);
        console.log("no answer for", req.method, pathname);
        missing(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwind(), answers()],
  server: { port: 5199, strictPort: true },
});
