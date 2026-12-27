import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Link, useLocation } from "wouter";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { toast } from "../ui/toast.tsx";
import type { Values } from "./fields.ts";
import { PRESETS } from "./presets.ts";
import { CaptionSample } from "./samples.tsx";
import { createStyle, useStyles } from "./server.ts";

export function StylesPage() {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const styles = useStyles();
  const create = useMutation({
    mutationFn: ({ name, values }: { name: string; values?: Values }) => createStyle(name, values),
    onSuccess: (id) => {
      void queries.invalidateQueries({ queryKey: ["styles"] });
      go(`/styles/${id}`);
    },
    onError: (error) => toast(error.message, { kind: "error" }),
  });
  return (
    <main className="h-full overflow-y-auto bg-bg-1">
      <div className="mx-auto flex max-w-220 flex-col gap-8 p-6">
        <header className="flex items-center gap-2">
          <IconButton label="All projects" onClick={() => go("/")}>
            <ArrowLeft aria-hidden />
          </IconButton>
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
          <ul className="flex flex-col divide-y divide-bg-3">
            {styles.data.map(({ id, name, examples, updatedAt }) => (
              <li key={id}>
                <Link
                  href={`/styles/${id}`}
                  className="flex items-center justify-between gap-4 rounded-control px-2 py-2.5 hover:bg-bg-2"
                >
                  <span className="truncate font-medium">{name}</span>
                  <span className="shrink-0 text-sm text-text-2">
                    {examples === 1 ? "1 video" : `${examples} videos`}, changed{" "}
                    {new Date(updatedAt).toLocaleDateString(undefined, {
                      day: "numeric",
                      month: "short",
                    })}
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
          <ul className="flex flex-wrap gap-4">
            {PRESETS.map(({ name, about, values }) => (
              <li key={name}>
                <button
                  type="button"
                  disabled={create.isPending}
                  className="flex h-full flex-col gap-2 rounded-dialog p-2 text-left hover:bg-bg-2"
                  onClick={() => create.mutate({ name, values })}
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
    </main>
  );
}
