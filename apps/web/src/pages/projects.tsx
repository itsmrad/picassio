import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { toast } from "../ui/toast.tsx";

export function ProjectsPage() {
  const [, go] = useLocation();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => read(api.projects.$get()) });
  const create = useMutation({
    mutationFn: () =>
      read(
        api.projects.$post({
          json: { name: "Untitled project", canvas: { width: 1080, height: 1920 } },
        }),
      ),
    onSuccess: (project) => go(`/project/${project.id}`),
    onError: (error) => toast(error.message, { kind: "error" }),
  });
  return (
    <main className="mx-auto max-w-160 p-6">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="font-semibold text-xl">Projects</h1>
        <Link href="/styles" className="mr-2 ml-auto rounded-control px-3 py-1 hover:bg-bg-3">
          Styles
        </Link>
        <Button look="primary" busy={create.isPending} onClick={() => create.mutate()}>
          New project
        </Button>
      </header>
      {projects.data?.length === 0 && <EmptyState title="No projects yet" />}
      <ul>
        {projects.data?.map((project) => (
          <li key={project.id}>
            <Link
              href={`/project/${project.id}`}
              className="block rounded-control px-2 py-1.5 hover:bg-bg-3"
            >
              {project.name}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
