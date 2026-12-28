import { AssetKind } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import { shownAsset } from "../shown.ts";
import { STOCK_SOURCES } from "../stock/sources.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Search = z.object({
  query: z.string().trim().min(1).max(200),
  kind: AssetKind,
  source: z.enum(STOCK_SOURCES).optional(),
  page: z.coerce.number().int().min(1).max(20).default(1),
});
const Choice = z.object({
  source: z.enum(STOCK_SOURCES),
  kind: AssetKind,
  // Becomes part of an address.
  id: z.string().regex(/^[\w-]{1,64}$/),
  projectId: z.string().nullish(),
});

export const stockRoutes = ({ projects, stock }: Services) =>
  new Hono<AppEnv>()
    .get("/", requireScope("read", "filtered"), valid("query", Search), async (c) =>
      c.json(await stock.search(c.get("userId"), c.req.valid("query"))),
    )
    .post("/", requireScope("edit", { body: "projectId" }), valid("json", Choice), async (c) => {
      const choice = c.req.valid("json");
      if (choice.projectId) await projects.get(choice.projectId, c.get("userId"), "edit");
      return c.json(shownAsset(await stock.add(c.get("userId"), choice), c.get("userId")), 201);
    });
