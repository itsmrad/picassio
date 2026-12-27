import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useLocation } from "wouter";
import { withoutEnding } from "../dock/place.ts";
import { addFiles, mediaType } from "../dock/uploads.ts";
import { api, read } from "../lib/api.ts";
import { toast } from "../ui/toast.tsx";
import { closest, type Size, sizeIn } from "./from-files.tsx";
import { sampleOps } from "./sample.ts";

export type ProjectItem = InferResponseType<typeof api.projects.$get>[number];

export const FORMATS = [
  { label: "Vertical, 9:16", width: 1080, height: 1920 },
  { label: "Wide, 16:9", width: 1920, height: 1080 },
  { label: "Square, 1:1", width: 1080, height: 1080 },
  { label: "Portrait, 4:5", width: 1080, height: 1350 },
];

const LIST = ["projects"];
const BIN = ["projects", "removed"];

export const useProjects = () =>
  useQuery({ queryKey: LIST, queryFn: () => read(api.projects.$get()) });
export const useBin = () =>
  useQuery({ queryKey: BIN, queryFn: () => read(api.projects.removed.$get()) });

const complain = (error: Error) => toast(error.message, { kind: "error" });

type NewProject = (Size & { sample?: boolean }) | { files: File[] };

/** Makes a project and opens it. Files go into its library, and the first picture sets its shape. */
export function useCreateProject() {
  const [, go] = useLocation();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (from: NewProject) => {
      const files = "files" in from ? from.files.filter((f) => f.size && mediaType(f)) : [];
      if ("files" in from && !files.length) {
        throw new Error("We can't read this. Use MP4, MOV, WebM, JPG, PNG, MP3 or WAV.");
      }
      const sample = "sample" in from && from.sample;
      const { width, height } =
        "files" in from ? closest(FORMATS, (await sizeIn(files)) ?? FORMATS[0]!) : from;
      const name = files[0] ? withoutEnding(files[0].name).slice(0, 200) : "Untitled project";
      const project = await read(
        api.projects.$post({
          json: { name: sample ? "Your first video" : name, canvas: { width, height } },
        }),
      );
      if ("files" in from) {
        const problems = await addFiles(from.files, project.id);
        if (problems.length) toast(problems.join(" "), { kind: "error" });
      }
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

/** Changes to a project in the list. The list changes at once and is read again afterwards. */
export function useProjectActions() {
  const queries = useQueryClient();
  const refresh = () => queries.invalidateQueries({ queryKey: LIST });
  const act = async (change: (list: ProjectItem[]) => ProjectItem[], request: Promise<unknown>) => {
    await queries.cancelQueries({ queryKey: LIST });
    edit(queries, change);
    try {
      await request;
    } catch (error) {
      complain(error as Error);
    }
    await refresh();
  };

  const restore = (id: string) =>
    act((list) => list, read(api.projects[":id"].restore.$post({ param: { id } })));
  return {
    restore,
    rename: (id: string, name: string) =>
      act(
        (list) => list.map((p) => (p.id === id ? { ...p, name } : p)),
        read(api.projects[":id"].$patch({ param: { id }, json: { name } })),
      ),
    duplicate: (id: string) =>
      act((list) => list, read(api.projects[":id"].duplicate.$post({ param: { id } }))),
    remove: async ({ id, name }: ProjectItem) => {
      await act(
        (list) => list.filter((p) => p.id !== id),
        read(api.projects[":id"].$delete({ param: { id } })).then(() =>
          toast(`"${name}" is in the bin.`, {
            action: { label: "Undo", run: () => void restore(id) },
          }),
        ),
      );
    },
  };
}

const edit = (queries: QueryClient, change: (list: ProjectItem[]) => ProjectItem[]) =>
  queries.setQueryData<ProjectItem[]>(LIST, (list) => list && change(list));
