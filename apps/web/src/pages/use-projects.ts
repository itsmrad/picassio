import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useLocation } from "wouter";
import { api, read } from "../lib/api.ts";
import { toast } from "../ui/toast.tsx";
import { sampleOps } from "./sample.ts";

export type ProjectItem = InferResponseType<typeof api.projects.$get>[number];

export const FORMATS = [
  { label: "Vertical, 9:16", width: 1080, height: 1920 },
  { label: "Wide, 16:9", width: 1920, height: 1080 },
  { label: "Square, 1:1", width: 1080, height: 1080 },
  { label: "Portrait, 4:5", width: 1080, height: 1350 },
];
/** Vertical until the first video or picture is added, which then sets the shape. */
export const MATCH_FIRST = { label: "Match my first video", width: 1080, height: 1920, auto: true };
type Size = { width: number; height: number; auto?: boolean };

const LIST = ["projects"];
const BIN = ["projects", "removed"];

export const useProjects = (enabled = true) =>
  useQuery({ queryKey: LIST, queryFn: () => read(api.projects.$get()), enabled });
export const useBin = () =>
  useQuery({ queryKey: BIN, queryFn: () => read(api.projects.removed.$get()) });

const complain = (error: Error) => toast(error.message, { kind: "error" });

/** Makes a project and opens it. */
export function useCreateProject() {
  const [, go] = useLocation();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({ sample, ...size }: Size & { sample?: boolean }) => {
      const { width, height, auto } = size;
      const project = await read(
        api.projects.$post({
          json: {
            name: sample ? "Your first video" : "Untitled project",
            canvas: { width, height, auto },
          },
        }),
      );
      if (sample) {
        const json = { ops: sampleOps(project.doc) as never, label: "Add the sample" };
        await read(api.projects[":id"].commits.$post({ param: project, json }));
      }
      return project;
    },
    onSuccess: (project) => {
      void queries.invalidateQueries({ queryKey: LIST });
      go(`/project/${project.id}`);
    },
    onError: complain,
  });
}

type Change = (list: ProjectItem[]) => ProjectItem[];

/**
 * Changes to a project in the list. The list changes at once and is read again afterwards. When
 * the server did not make the change, `back` takes it out again. Each resolves to whether it worked.
 */
export function useProjectActions() {
  const queries = useQueryClient();
  const edit = (change: Change) =>
    queries.setQueryData<ProjectItem[]>(LIST, (list) => list && change(list));
  const act = async (request: () => Promise<unknown>, change?: Change, back?: Change) => {
    await queries.cancelQueries({ queryKey: LIST });
    if (change) edit(change);
    let worked = true;
    try {
      await request();
    } catch (error) {
      worked = false;
      if (back) edit(back);
      complain(error as Error);
    }
    // Not waited for: without a connection it would only end when that is back.
    const refreshed = queries.invalidateQueries({ queryKey: LIST });
    if (worked) await refreshed;
    return worked;
  };
  const named =
    (id: string, name: string): Change =>
    (list) =>
      list.map((p) => (p.id === id ? { ...p, name } : p));

  const restore = (id: string) =>
    act(() => read(api.projects[":id"].restore.$post({ param: { id } })));
  return {
    restore,
    rename: ({ id, name: old }: ProjectItem, name: string) =>
      act(
        () => read(api.projects[":id"].$patch({ param: { id }, json: { name } })),
        named(id, name),
        named(id, old),
      ),
    duplicate: (id: string) =>
      act(() => read(api.projects[":id"].duplicate.$post({ param: { id } }))),
    remove: async (project: ProjectItem) => {
      const { id, name } = project;
      const worked = await act(
        () => read(api.projects[":id"].$delete({ param: { id } })),
        (list) => list.filter((p) => p.id !== id),
        // Newest first, as the server sends them.
        (list) =>
          [...list.filter((p) => p.id !== id), project].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt),
          ),
      );
      if (worked) {
        toast(`"${name}" is in the bin.`, {
          action: { label: "Undo", run: () => void restore(id) },
        });
      }
    },
  };
}
