import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useLocation } from "wouter";
import { ApiError, api, read } from "../lib/api.ts";
import { Page } from "../pages/page.tsx";
import { SignInPage } from "../pages/sign-in.tsx";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { toast } from "../ui/toast.tsx";
import { usePageTitle } from "../ui/use-page-title.ts";
import { ManyParts } from "./field-row.tsx";
import { type FieldInfo, kindOf, nameOf, unitOf, type Values } from "./fields.ts";
import { Sections } from "./sections.tsx";

/** A style that somebody shared, for whoever has the link, signed in or not. */
export function SharedStylePage({ id, signedIn }: { id: string; signedIn: boolean }) {
  const [, go] = useLocation();
  const [signingIn, setSigningIn] = useState(false);
  const { data, error, refetch } = useQuery({
    queryKey: ["shared-style", id],
    queryFn: async () => {
      const style = await read(api["shared-styles"][":id"].$get({ param: { id } }));
      return style as unknown as Shared;
    },
  });
  const copy = useMutation({
    mutationFn: () => read(api.shares[":id"].copy.$post({ param: { id } })),
    onSuccess(style) {
      toast("This style is yours now. Change it as you like.");
      go(`/styles/${style.id}`);
    },
    onError(failed) {
      if (isGone(failed)) void refetch();
      else toast(failed.message, { kind: "error" });
    },
  });
  // After a failure too: once sharing has ended, what was read before is not shown any more.
  const gone = isGone(error);
  usePageTitle(gone ? "Style not available" : (data?.name ?? "Shared style"));

  if (signingIn && !signedIn) return <SignInPage />;
  if (gone || (error && !data)) {
    return (
      <Page visitor={!signedIn}>
        <h1 className="sr-only">Shared style</h1>
        <EmptyState
          isError
          className="py-24"
          title={gone ? "This style is not available" : "The style did not open"}
          hint={gone ? "The link may be wrong, or its owner stopped sharing it." : error?.message}
          action={gone ? undefined : <Button onClick={() => refetch()}>Try again</Button>}
        />
      </Page>
    );
  }
  if (!data) return <Page visitor={!signedIn}>{null}</Page>;
  const { name, values, guesses, fields } = data;
  return (
    <Page key="style" visitor={!signedIn}>
      <div className="flex flex-col gap-8">
        <header className="flex items-start gap-4 max-md:flex-col">
          <div className="min-w-0 flex-1">
            <h1 className="wrap-anywhere font-semibold text-xl">{name}</h1>
            <p className="text-text-2">
              A style for editing videos. Your copy is yours to change and use on your projects.
            </p>
          </div>
          {signedIn ? (
            <Button look="primary" busy={copy.isPending} onClick={() => copy.mutate()}>
              Copy to my styles
            </Button>
          ) : (
            <Button look="primary" onClick={() => setSigningIn(true)}>
              Sign in to copy it
            </Button>
          )}
        </header>
        {fields.length === 0 && (
          <EmptyState title="Nothing here yet" hint="The owner has not added anything to it." />
        )}
        <Sections
          values={values}
          fields={fields}
          row={(field) => (
            <li
              key={field.key}
              className="grid min-h-9 grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_64px] items-center gap-3 py-1 max-md:grid-cols-2"
            >
              <span className="text-text-2">{field.label}</span>
              <Shown field={field} value={values[field.key]} />
              <span className="text-sm text-text-2 max-md:empty:hidden">
                {guesses.includes(field.key) && "A guess"}
              </span>
            </li>
          )}
        />
      </div>
    </Page>
  );
}

interface Shared {
  name: string;
  values: Values;
  guesses: string[];
  fields: FieldInfo[];
}

const isGone = (error: unknown) => error instanceof ApiError && error.status === 404;

function Shown({ field, value }: { field: FieldInfo; value: unknown }) {
  switch (kindOf(field)) {
    case "yes":
      return value ? "Yes" : "No";
    case "choice":
      return nameOf(String(value));
    case "color":
      return value === null ? (
        "None"
      ) : (
        <span className="flex items-center gap-2">
          <span
            aria-hidden
            className="size-5 rounded-clip outline outline-line"
            style={{ background: String(value) }}
          />
          {String(value)}
        </span>
      );
    case "number": {
      const { unit, scale } = unitOf(field);
      return `${Number((Number(value) / scale).toFixed(2))}${unit}`;
    }
    default:
      return <ManyParts field={field} value={value} />;
  }
}
