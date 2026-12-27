import { useQuery } from "@tanstack/react-query";
import { api, read } from "../lib/api.ts";
import { useCommandMenu, useFinder } from "../ui/shortcuts.ts";

/** Lets Ctrl+K open the other projects. The list is loaded when the menu first opens. */
export function useProjectFinder(go: (path: string) => void, current?: string) {
  const enabled = useCommandMenu((s) => s.open);
  const { data } = useQuery({
    queryKey: ["projects"],
    queryFn: () => read(api.projects.$get()),
    enabled,
  });
  useFinder(
    () =>
      (data ?? [])
        .filter(({ id }) => id !== current)
        .map(({ id, name }) => ({
          label: name,
          group: "Open a project",
          run: () => go(`/project/${id}`),
        })),
    data,
  );
}
