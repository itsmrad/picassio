import { type ComponentProps, lazy, Suspense } from "react";
import { Boundary } from "../ui/boundary.tsx";

const Dialog = lazy(async () => ({ default: (await import("./people-dialog.tsx")).PeopleDialog }));

/** The dialog with who works on a project. Its code is loaded when it is first opened. */
export const People = (props: ComponentProps<typeof Dialog>) => (
  <Boundary>
    <Suspense>
      <Dialog {...props} />
    </Suspense>
  </Boundary>
);
