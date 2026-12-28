import { useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";

export type ProjectItem = InferResponseType<typeof api.projects.$get>[number];

export const LIST = ["projects"];
export const useProjects = (enabled = true) =>
  useQuery({ queryKey: LIST, queryFn: () => read(api.projects.$get()), enabled });
