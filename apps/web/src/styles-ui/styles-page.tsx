import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ago } from "../lib/format.ts";
import { Page } from "../pages/page.tsx";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { toast } from "../ui/toast.tsx";
import { CaptionSample } from "./samples.tsx";
import { createStyle, usePresets, useStyles } from "./server.ts";

export function StylesPage() {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const styles = useStyles();
  const presets = usePresets();
  const create = useMutation({
    mutationFn: createStyle,
    onSuccess: ({ id }) => {
      void queries.invalidateQueries({ queryKey: ["styles"] });
      go(`/styles/${id}`);
    },
    onError: (error) => toast(error.message, { kind: "error" }),
  });
  return (
    <Page>
      <div className="flex flex-col gap-8">
        <header className="flex items-center gap-2 max-md:-mt-2">
          <h1 className="flex-1 font-semibold text-xl">Styles</h1>
          <Button
            look="primary"
            busy={create.isPending}
            onClick={() => create.mutate({ name: "My style" })}
          >
            Copy a style
          </Button>
        </header>
        {styles.error && (
          <EmptyState
            title="Your styles did not load"
            hint={styles.error.message}
            action={<Button onClick={() => styles.refetch()}>Try again</Button>}
          />
        )}
        {styles.data?.length === 0 && (
          <EmptyState
            title="No styles yet"
            hint="Add videos you like, and we measure how they are edited: captions, colours, pace, sound, and more."
          />
        )}
        {!!styles.data?.length && (
          <ul className="-mx-2 flex flex-col divide-y divide-line">
            {styles.data.map(({ id, name, examples, updatedAt }) => (
              <li key={id}>
                <Link
                  href={`/styles/${id}`}
                  className="flex items-center justify-between gap-4 rounded-control px-2 py-2.5 hover:bg-bg-2"
                >
                  <span className="truncate font-medium">{name}</span>
                  <span className="shrink-0 text-sm text-text-2">
                    {examples > 0 && (examples === 1 ? "1 video, " : `${examples} videos, `)}
                    {ago(updatedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <section aria-labelledby="presets">
          <h2 id="presets" className="mb-2 font-semibold text-lg">
            Or start from one of these
          </h2>
          {presets.error && (
            <p role="alert" className="flex items-center gap-2 text-text-2">
              They did not load. {presets.error.message}
              <Button size="sm" onClick={() => presets.refetch()}>
                Try again
              </Button>
            </p>
          )}
          <ul className="-mx-2 grid gap-4 md:grid-cols-2">
            {presets.data?.map(({ id, name, about, values }) => (
              <li key={id}>
                <button
                  type="button"
                  disabled={create.isPending}
                  className="flex h-full flex-col gap-2 rounded-dialog p-2 text-left hover:bg-bg-2"
                  onClick={() => create.mutate({ name, preset: id })}
                >
                  <CaptionSample values={values} height={150} />
                  <span>
                    <span className="block font-medium">{name}</span>
                    <span className="block text-sm text-text-2">{about}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Page>
  );
}
