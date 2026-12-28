import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Button } from "../ui/button.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Loading } from "../ui/loading.tsx";

interface SectionProps {
  title: string;
  intro: ReactNode;
  /** The main button. */
  action?: ReactNode;
  children: ReactNode;
}

export function Section({ title, intro, action, children }: SectionProps) {
  return (
    <section className="grid gap-4">
      <header className="flex items-start gap-4 max-md:flex-col">
        <div className="grid flex-1 gap-1">
          <h2 className="font-semibold">{title}</h2>
          <p className="text-pretty text-text-2">{intro}</p>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export const Rows = ({ label, children }: { label: string; children: ReactNode }) => (
  <ul aria-label={label} className="divide-y divide-line border-line border-y">
    {children}
  </ul>
);

/** A row's small print: short facts side by side. */
export const Facts = ({ children }: { children: ReactNode }) => (
  <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-text-2">{children}</p>
);

export const Problem = ({ error }: { error: Error | null }) =>
  error && (
    <p role="alert" className="text-danger">
      {error.message}
    </p>
  );

/** Shows `children` once the data is there. */
export function Loaded<T>(props: {
  query: UseQueryResult<T>;
  what: string;
  children: (data: T) => ReactNode;
}) {
  const { query, what, children } = props;
  if (query.data !== undefined) return children(query.data);
  if (query.isPending) return <Loading what={what} />;
  return (
    <EmptyState
      isError
      title={`Your ${what} did not load`}
      hint={query.error?.message}
      action={<Button onClick={() => query.refetch()}>Try again</Button>}
    />
  );
}

interface ConfirmProps {
  open: boolean;
  title: string;
  /** What will happen. */
  text: string;
  /** The word on the button. */
  action: string;
  busy: boolean;
  error: Error | null;
  onConfirm(): void;
  onClose(): void;
}

export function Confirm(props: ConfirmProps) {
  const { open, title, text, action, busy, error, onConfirm, onClose } = props;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={text}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button look="danger" busy={busy} onClick={onConfirm}>
            {action}
          </Button>
        </>
      }
    >
      {error && <Problem error={error} />}
    </Dialog>
  );
}

export const TextLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className="font-medium text-text-1 underline underline-offset-2 hover:no-underline"
  >
    {children}
  </a>
);
