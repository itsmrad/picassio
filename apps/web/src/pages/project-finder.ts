import { useCommandMenu, useFinder } from "../ui/shortcuts.ts";
import { useProjects } from "./project-list.ts";

/** Lets Ctrl+K open the other projects. The list is loaded when the menu first opens. */
export function useProjectFinder(go: (path: string) => void, current?: string) {
  const { data, error } = useProjects(useCommandMenu((s) => s.open));
  useFinder(
    () =>
      (data ?? (error ? [] : undefined))
        ?.filter(({ id }) => id !== current)
        .map(({ id, name }) => ({
          label: name,
          group: "Open a project",
          run: () => go(`/project/${id}`),
        })),
    data,
    error,
  );
}
