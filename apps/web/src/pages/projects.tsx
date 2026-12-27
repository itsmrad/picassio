import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";
import { useProjectFinder } from "./project-finder.ts";

export function ProjectsPage() {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => read(api.projects.$get()) });
  const create = useMutation({
    mutationFn: () =>
      read(
        api.projects.$post({
          json: { name: "Untitled project", canvas: { width: 1080, height: 1920 } },
        }),
      ),
    onSuccess: (project) => {
      void queries.invalidateQueries({ queryKey: ["projects"] });
      go(`/project/${project.id}`);
    },
    onError: (error) => toast(error.message, { kind: "error" }),
  });
  useActions([{ label: "New project", group: "Projects", run: () => create.mutate() }]);
  useProjectFinder(go);
  return (
    <main className="mx-auto max-w-160 p-6">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="font-semibold text-xl">Projects</h1>
        <Button look="primary" busy={create.isPending} onClick={() => create.mutate()}>
          New project
        </Button>
      </header>
      {projects.isPending && (
        <p role="status" className="px-2 text-text-2">
          Loading your projects
        </p>
      )}
      {projects.error && !projects.data && (
        <EmptyState
          title="Your projects did not load"
          hint={projects.error.message}
          action={<Button onClick={() => projects.refetch()}>Try again</Button>}
        />
      )}
      {projects.data?.length === 0 && <EmptyState title="No projects yet" />}
      <ul>
        {projects.data?.map((project) => (
          <li key={project.id}>
            <Link
              href={`/project/${project.id}`}
              className="block rounded-control px-2 py-1.5 hover:bg-bg-3 max-md:py-3"
            >
              {project.name}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
