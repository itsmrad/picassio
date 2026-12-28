import { type ComponentType, lazy, type ReactNode, Suspense, useState } from "react";
import { Boundary } from "./boundary.tsx";
import { Loading } from "./loading.tsx";

/**
 * A part of a page that loads when it is first shown, or before that with `load`. While it is on its
 * way `waiting` shows, and when it cannot be loaded it says so.
 */
export function part<P extends object>(
  get: () => Promise<ComponentType<P>>,
  waiting: ReactNode = <Loading />,
) {
  let loaded: ComponentType<P> | undefined;
  const load = async () => {
    loaded = await get();
    return loaded;
  };
  const Later = lazy(async () => ({ default: await load() })) as unknown as ComponentType<P>;
  function Part(props: P) {
    // One that is there already shows at once, so that the focus can go to a field in it.
    const [Content] = useState(() => loaded ?? Later);
    return (
      <Boundary>
        <Suspense fallback={waiting}>
          <Content {...props} />
        </Suspense>
      </Boundary>
    );
  }
  return Object.assign(Part, { load });
}

/** Loads parts before anyone asks, so that they open at once, also when the connection drops later. */
export function loadEarly(...parts: { load(): Promise<unknown> }[]) {
  for (const { load } of parts) load().catch(() => {});
}
