import { Link } from "wouter";
import { ago } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Page } from "./page.tsx";
import { useBin, useProjectActions } from "./use-projects.ts";

export function BinPage() {
  const bin = useBin();
  const { restore } = useProjectActions();
  return (
    <Page wide>
      <div className="mb-4 flex items-center gap-2 max-md:-mt-2">
        <h1 tabIndex={-1} className="flex-1 font-semibold text-xl">
          Bin
        </h1>
        <Link
          href="/"
          className="inline-flex h-7 items-center max-md:h-11 rounded-control px-3 font-medium text-text-2 hover:bg-bg-3 hover:text-text-1"
        >
          All projects
        </Link>
      </div>
      {bin.error && !bin.data && (
        <EmptyState
          className="py-24"
          title="The bin did not load"
          hint={bin.error.message}
          action={<Button onClick={() => bin.refetch()}>Try again</Button>}
        />
      )}
      {bin.data?.length === 0 && (
        <EmptyState
          className="py-24"
          title="The bin is empty"
          hint="Projects you delete wait here for 7 days."
        />
      )}
      {!!bin.data?.length && (
        <p className="mb-2 text-text-2">Projects wait here for 7 days, then they are gone.</p>
      )}
      <ul className="divide-y divide-line">
        {bin.data?.map((project) => (
          <li key={project.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{project.name}</p>
              <p className="text-sm text-text-2">Deleted {ago(project.deletedAt!)}</p>
            </div>
            <Button
              onClick={async () => {
                // Its row, and with it this button, is about to go.
                if (await restore(project.id)) focusHeading();
              }}
              aria-label={`Restore ${project.name}`}
            >
              Restore
            </Button>
          </li>
        ))}
      </ul>
    </Page>
  );
}
