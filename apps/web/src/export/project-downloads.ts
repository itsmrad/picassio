import { api, read } from "../lib/api.ts";
import type { MenuEntry } from "../ui/menu.tsx";
import { toast } from "../ui/toast.tsx";
import { downloadFrom, saveFile } from "./save-file.ts";

type File = "project.json" | "timeline.otio" | "timeline.fcpxml";

/** Everything a person can take a project out as. */
export function projectDownloads({ id, name }: { id: string; name: string }): MenuEntry[] {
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
  return [
    { label: "Download project file", onSelect: () => void save("project.json") },
    {
      label: "Download with media (zip)",
      onSelect: () => downloadFrom(`/api/projects/${id}/package`),
    },
    {
      label: "Timeline for another editor",
      items: [
        { label: "OpenTimelineIO (.otio)", onSelect: () => void save("timeline.otio") },
        { label: "FCPXML (.fcpxml)", onSelect: () => void save("timeline.fcpxml") },
        {
          heading:
            "Graphics, colour changes, and movement are left out. The zip has the media and the full list.",
        },
      ],
    },
  ];
}
