import { UNTITLED } from "@picassio/core/ids";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { addFiles, mediaType } from "../dock/uploads.ts";
import { api, read } from "../lib/api.ts";
import { withoutEnding } from "../lib/format.ts";
import { toast } from "../ui/toast.tsx";
import { LIST, type ProjectItem } from "./project-list.ts";
import { sampleOps } from "./sample.ts";

export const FORMATS = [
  { label: "Vertical, 9:16", width: 1080, height: 1920 },
  { label: "Wide, 16:9", width: 1920, height: 1080 },
  { label: "Square, 1:1", width: 1080, height: 1080 },
  { label: "Portrait, 4:5", width: 1080, height: 1350 },
];
/** Vertical until the first video or picture is added, which then sets the shape. */
export const MATCH_FIRST = { label: "Match my first video", width: 1080, height: 1920, auto: true };

const BIN = ["projects", "removed"];

/** Projects, episodes, and whole series, the last removed first. */
export const useBin = () =>
  useQuery({
    queryKey: BIN,
    queryFn: async () => {
      const [projects, series] = await Promise.all([
        read(api.projects.removed.$get()),
        read(api.series.removed.$get()),
      ]);
      return [
        ...projects.map(({ id, name, deletedAt, seriesName, season, episodeNo }) => ({
          ...{ id, name, deletedAt, isSeries: false },
          about: seriesName && `Season ${season}, episode ${episodeNo} of ${seriesName}`,
        })),
        ...series.map(({ projectName, ...one }) => ({
          ...{ ...one, isSeries: true },
          about: `Series in ${projectName}`,
        })),
      ].sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!));
    },
  });

const complain = (error: Error) => toast(error.message, { kind: "error" });

interface NewProject {
  width: number;
  height: number;
  auto?: boolean;
  sample?: boolean;
  /** Opens the screen that asks what the video is about. */
  brief?: boolean;
  files?: File[];
}

/** Makes a project and opens it. Files go into its library. */
export function useCreateProject() {
  const [, go] = useLocation();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async ({ width, height, auto, sample, files }: NewProject) => {
      const usable = files?.filter((f) => f.size && mediaType(f)) ?? [];
      if (files && !usable.length) {
        throw new Error("We can't read this. Use MP4, MOV, WebM, JPG, PNG, MP3 or WAV.");
      }
      // A video says more about the project than the song dropped with it.
      const first = usable.find((f) => !mediaType(f)!.startsWith("audio")) ?? usable[0];
      const name = first ? withoutEnding(first.name).slice(0, 200) : UNTITLED;
      const project = await read(
        api.projects.$post({
          json: { name: sample ? "Your first video" : name, canvas: { width, height, auto } },
        }),
      );
      if (files) {
        const problems = await addFiles(files, project.id);
        if (problems.length) toast(problems.join(" "), { kind: "error" });
      }
      if (sample) {
        const json = { ops: sampleOps(project.doc) as never, label: "Add the sample" };
        await read(api.projects[":id"].commits.$post({ param: project, json }));
      }
      return project;
    },
    onSuccess: (project, { brief }) => {
      void queries.invalidateQueries({ queryKey: LIST });
      // Someone who went elsewhere meanwhile finds it in the list.
      if (location.pathname === "/") go(`/project/${project.id}`, { state: { brief } });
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
    refresh: () => queries.invalidateQueries({ queryKey: LIST }),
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
