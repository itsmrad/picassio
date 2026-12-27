import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { playback } from "../../src/editor/playback.ts";
import { createEditor, EditorContext } from "../../src/editor/store.ts";
import { api, read } from "../../src/lib/api.ts";
import { Preview } from "../../src/preview/preview.tsx";
import "../../src/styles.css";
import { Timeline } from "../../src/timeline/timeline.tsx";
import { view } from "../../src/timeline/view.ts";

/** Only the preview and the timeline, for browser tests: /test/page/?project=prj_... */
const id = new URLSearchParams(location.search).get("project")!;
const project = await read(api.projects[":id"].$get({ param: { id } }));
const editor = createEditor(project);
Object.assign(window, { editor, playback, view });

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    <EditorContext value={editor}>
      <div className="flex h-full flex-col gap-px">
        <div className="min-h-0 flex-1">
          <Preview />
        </div>
        <div className="h-80">
          <Timeline />
        </div>
      </div>
    </EditorContext>
  </QueryClientProvider>,
);
