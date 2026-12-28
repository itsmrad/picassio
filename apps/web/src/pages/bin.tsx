import { Link } from "wouter";
import { ago } from "../lib/format.ts";
import { useSeriesActions } from "../series/server.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { focusHeading } from "../ui/focus-heading.ts";
import { Page } from "./page.tsx";
import { useBin, useProjectActions } from "./use-projects.ts";

export function BinPage() {
  const bin = useBin();
  const { restore } = useProjectActions();
  const series = useSeriesActions();
  return (
    <Page wide>
      <div className="mb-4 flex items-center gap-2 touch:-mt-2">
        <h1 tabIndex={-1} className="flex-1 font-semibold text-xl">
          Bin
        </h1>
        <Link
          href="/"
          className="inline-flex h-7 items-center touch:h-11 rounded-control px-3 font-medium text-text-2 hover:bg-bg-3 hover:text-text-1"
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
          hint="What you delete waits here for 7 days."
        />
      )}
      {!!bin.data?.length && (
        <p className="mb-2 text-text-2">What you delete waits here for 7 days, then it is gone.</p>
      )}
      <ul className="divide-y divide-line">
        {bin.data?.map((project) => (
          <li key={project.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{project.name}</p>
              <p className="truncate text-sm text-text-2">
                {project.about && `${project.about}, deleted `}
                {!project.about && "Deleted "}
                {ago(project.deletedAt!)}
              </p>
            </div>
            <Button
              onClick={async () => {
                // Its row, and with it this button, is about to go.
                const back = project.isSeries ? series.restore : restore;
                if (await back(project.id)) focusHeading();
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
