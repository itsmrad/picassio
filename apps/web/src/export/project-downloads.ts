import { api, read } from "../lib/api.ts";
import { type MenuEntry, menuItem } from "../ui/menu.tsx";
import type { Action } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";
import { downloadFrom, saveFile } from "./save-file.ts";

type File = "project.json" | "timeline.otio" | "timeline.fcpxml";

interface Project {
  id: string;
  name: string;
}

/** Everything a person can take a project out as: the file, the zip, and two timelines. */
export function downloadActions({ id, name }: Project) {
  const save = async (file: File) => {
    try {
      const request = api.projects[":id"].package[":file"].$get({ param: { id, file } });
      const content = await read(
        request.then((answer) => ({
          ok: answer.ok,
          status: answer.status,
          json: () => (answer.ok ? answer.blob() : answer.json()) as Promise<Blob>,
        })),
      );
      saveFile(`${name}.${file.split(".").pop()}`, content);
    } catch (error) {
      toast((error as Error).message, { kind: "error" });
    }
  };
  const action = (label: string, run: () => void, short?: string): Action => ({
    label,
    short,
    group: "Editor",
    run,
  });
  const timeline = (short: string, file: File) =>
    action(`Download timeline: ${short}`, () => void save(file), short);
  return [
    action("Download project file", () => void save("project.json")),
    action("Download with media (zip)", () => downloadFrom(`/api/projects/${id}/package`)),
    timeline("OpenTimelineIO (.otio)", "timeline.otio"),
    timeline("FCPXML (.fcpxml)", "timeline.fcpxml"),
  ];
}

export function projectDownloads(project: Project): MenuEntry[] {
  const items = downloadActions(project).map(menuItem);
  return [
    ...items.slice(0, 2),
    // Not a menu inside the menu: on a phone there is no room beside it.
    {
      heading:
        "Timeline for another editor. Graphics, colour changes, and movement are left out; the zip has the full list.",
    },
    ...items.slice(2),
  ];
}
