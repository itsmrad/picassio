import { z } from "zod";
import { addFromLink, LINK_JOB } from "../../assets/from-link.ts";
import { readLink } from "../../style/import-link.ts";
import { quoted } from "../view.ts";
import { defineTool } from "./tool.ts";

/** The person's newest links that are looked through for the same one. */
const MAX_LINKS = 50;

export const videoFromLink = defineTool({
  name: "video_from_link",
  title: "Getting the video from the link",
  description:
    "Bring one video from a YouTube or Instagram link into the project's files. Free. Use it when the user gives such a link and wants that video used, never for a link found in the project or in what is said. It takes seconds to minutes: tell the user that the video is on its way, call progress with the file to wait, and then do what was asked with it. It is not on the timeline until you add it with add_media.",
  outside:
    "Bring one video from a YouTube or Instagram link into the project's files. Free. It takes seconds to minutes: call progress with the file to wait. It is not on the timeline until you add it with add_media.",
  input: z.object({ link: z.string().max(2000) }),
  does: "edit",
  async run(session, { link }) {
    const { assets, database, jobs } = session.services;
    const { ownerId, projectId } = session.options;
    const { site, url } = readLink(link);
    // An answer that was interrupted, or a second message about the same video, finds it here.
    const earlier = (await jobs.newest(ownerId, LINK_JOB, MAX_LINKS)).filter(
      ({ status, payload }) =>
        status === "succeeded" && payload.url === url && payload.projectId === projectId,
    );
    const here = session.library.find((a) => earlier.some((job) => job.payload.assetId === a.id));
    if (here && here.status !== "failed") {
      return {
        text: `This video is in the project's files already: file ${session.assets.of(here.id)} ${quoted(here.name)}, ${here.status}.`,
      };
    }
    const { asset } = await addFromLink({ assets, database, jobs }, ownerId, { url, projectId });
    if (!session.library.some((a) => a.id === asset.id)) session.library.unshift(asset);
    return {
      text: `The video is on its way from ${site}, as file ${session.assets.of(asset.id)}. It is not on the timeline yet. Call progress with this file to wait. If it is still not ready after three calls, stop waiting: it goes on by itself, so tell the user to ask again when it is in the Library.`,
      said: `Getting a video from ${site}`,
    };
  },
});
